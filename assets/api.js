// Club FM talks to its server at api.maplefm.gg (same site as maplefm.gg, so phones keep the sign-in). The switch-over
// below is kept for a second address; today both are api.maplefm.gg.
(function () {
  var A = "https://api.maplefm.gg", B = "https://api.maplefm.gg", alt = false;
  try { var t = +localStorage.getItem("fm-api-alt") || 0; alt = Date.now() - t < 10 * 60e3; } catch (e) {}
  window.FM_API = alt ? B : A;
  var f0 = window.fetch.bind(window);
  // The sign-in also comes back as a token in the address (#signed-in&fmt=...). It is kept in this browser and sent with
  // each call to the server, so browsers that block cross-site cookies (iPhones, Safari, some Chrome setups) stay signed in.
  var TOK = ""; try { TOK = localStorage.getItem("fm-tok") || ""; } catch (e) {}
  var hm = /[#&]fmt=([^&]+)/.exec(location.hash);
  if (hm) {
    TOK = decodeURIComponent(hm[1]); try { localStorage.setItem("fm-tok", TOK); } catch (e) {}
    try { history.replaceState(null, "", location.pathname + location.search + location.hash.replace(/&?fmt=[^&]+/, "")); } catch (e) {}
  }
  function f(u, o) {
    if (typeof u === "string" && (u.indexOf(A) === 0 || u.indexOf(B) === 0)) {
      if (/\/logout(\?|$)/.test(u)) { TOK = ""; try { localStorage.removeItem("fm-tok"); } catch (e) {} }
      else if (TOK) { o = Object.assign({}, o || {}); var h = new Headers(o.headers || {}); if (!h.has("Authorization")) h.set("Authorization", "Bearer " + TOK); o.headers = h; }
    }
    return f0(u, o);
  }
  function swap(u) { return B + u.slice(A.length); }
  function useAlt() { window.FM_API = B; try { localStorage.setItem("fm-api-alt", String(Date.now())); } catch (e) {} relink(); }
  function relink() { document.querySelectorAll('a[href^="' + A + '"]').forEach(function (a) { a.href = swap(a.getAttribute("href")); }); }
  // A save the server turned down (too big, or a fault of its own) is counted, so the watchdog can say so. Which save and the
  // answer's number, nothing about who or what; the same one at most every 10 minutes from a page. An ordinary "no" (signed
  // out, an offer too low) isn't counted. Too big has a name of its own (save-big): the server's total by name is never cut.
  var TOLD = {};
  function refused(u, o, r) {
    try {
      if (!r || !o || !/^(POST|PUT|DELETE)$/i.test(o.method || "") || !(r.status === 413 || r.status >= 500) || navigator.webdriver || !navigator.sendBeacon) return r;
      var p = u.slice(A.length).split("?")[0]; if (/^\/(hit|speed)$/.test(p)) return r;
      var k = "#jserr:save" + (r.status === 413 ? "-big:" : ":") + r.status + " " + p.split("/").slice(0, 3).join("/").replace(/[^a-z/-]+/gi, ""), t = Date.now();
      if (TOLD[k] && t - TOLD[k] < 10 * 60e3) return r;
      TOLD[k] = t; navigator.sendBeacon(A + "/hit", new Blob([JSON.stringify({ p: k, r: "", q: "" })], { type: "text/plain" }));
    } catch (e) {}
    return r;
  }
  window.fetch = function (u, o) {
    if (u && typeof u === "object" && u.url) return f0(u, o);
    if (typeof u !== "string" || u.indexOf(A) !== 0) return f(u, o);
    var note = function (r) { return refused(u, o, r); };
    if (window.FM_API === B) return f(swap(u), o).then(note);
    return f(u, o).catch(function (e) { useAlt(); return f(swap(u), o); }).then(note);
  };
  if (navigator.sendBeacon) { var sb = navigator.sendBeacon.bind(navigator); navigator.sendBeacon = function (u, d) { return sb(typeof u === "string" && u.indexOf(A) === 0 && window.FM_API === B ? swap(u) : u, d); }; }
  // links made later (sign-in buttons and the like) follow along when clicked
  document.addEventListener("click", function (e) { if (window.FM_API !== B) return; var a = e.target.closest && e.target.closest('a[href^="' + A + '"]'); if (a) a.href = swap(a.getAttribute("href")); }, true);
  if (alt) document.addEventListener("DOMContentLoaded", relink);
})();
