// Back lands where you left (Dec 2 2026). The training tool and the quest log draw their lists after their data
// loads, so the browser put the page back before it was full height and Back landed 100 to 200 px high. This keeps
// each page's own scroll spot for the tab, and on Back or Forward puts it back once the page is tall enough again.
(function () {
  "use strict";
  var KEY = "fm-sy:" + location.pathname, S;
  try { S = window.sessionStorage; S.getItem(KEY); } catch (e) { return; }
  function save() { try { S.setItem(KEY, JSON.stringify({ y: Math.round(scrollY), h: location.hash, t: Date.now() })); } catch (e) {} }
  addEventListener("pagehide", save);
  document.addEventListener("visibilitychange", function () { if (document.visibilityState === "hidden") save(); });
  var nav = (performance.getEntriesByType && performance.getEntriesByType("navigation")[0]) || {};
  if (nav.type !== "back_forward") return;
  var was; try { was = JSON.parse(S.getItem(KEY) || "null"); } catch (e) { was = null; }
  if (!was || !(was.y > 0) || was.h !== location.hash) return;
  try { history.scrollRestoration = "manual"; } catch (e) {}
  var t0 = Date.now(), done = false, touched = false;
  // the reader's own scrolling always wins
  ["wheel", "touchstart", "keydown", "mousedown"].forEach(function (ev) { addEventListener(ev, function () { touched = true; }, { passive: true, once: true }); });
  function go() {
    if (done || touched) return;
    var room = document.documentElement.scrollHeight - innerHeight;
    if (room >= was.y) { scrollTo(0, was.y); if (Math.abs(scrollY - was.y) < 2 && Date.now() - t0 > 1500) { done = true; return; } }
    else scrollTo(0, Math.max(0, room));
    if (Date.now() - t0 < 6000) setTimeout(go, 120); else done = true;
  }
  if (document.readyState === "complete") go(); else addEventListener("load", go);
  addEventListener("pageshow", function (e) { if (e.persisted) { done = true; } });
})();
