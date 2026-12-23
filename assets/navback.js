// Getting back, on every page (Nov 19 2026 battle test):
//  1. A Top button once you are well down a long page. It brings the menu back with it. On a phone it waits for the first
//     scroll up, so it never sits on the words a link has just opened in the middle of a page, and fades two seconds after
//     the scrolling stops, so it never stays on the words you are reading. The next scroll up brings it back.
//  2. The board on a phone: its menu sits above the search and scrolls away with the page. Scroll up and a copy of the
//     menu slides in at the top (the search moves down under it); scroll down and it slides away again.
(function () {
  "use strict";
  var reduce = matchMedia("(prefers-reduced-motion: reduce)").matches, phone = function () { return innerWidth <= 700; };
  var top = document.createElement("button"); top.type = "button"; top.className = "sn-top"; top.hidden = true;
  top.setAttribute("aria-label", "Back to the top of the page"); top.innerHTML = '<span aria-hidden="true">↑</span> Top';
  top.addEventListener("click", function () {
    window.scrollTo({ top: 0, behavior: reduce ? "auto" : "smooth" });
    var n = document.querySelector(".sitenav.sn-pin"); if (n) n.classList.remove("sn-hide");
    hideFloat();
  });
  document.body.appendChild(top);
  var REST = 2000, FADE = 250, rest = 0;
  function away() {
    // a finger, a switch or the keyboard on it keeps it
    if (top.matches(":active,:focus-visible")) { rest = setTimeout(away, REST); return; }
    top.classList.add("sn-away"); rest = setTimeout(function () { top.hidden = true; }, reduce ? 0 : FADE);
  }
  function showTop(on) {
    clearTimeout(rest); top.hidden = !on; top.classList.remove("sn-away");
    if (on && phone()) rest = setTimeout(away, REST);
  }

  var home = document.querySelector(".sitenav.sn-home"), fl = null;
  // the copy is made the first time it is needed, so the page itself still has one menu
  function makeFloat() {
    if (fl || !home || !home.querySelector(".sn-links")) return fl;
    fl = document.createElement("nav"); fl.className = "sitenav sn-float"; fl.setAttribute("aria-label", "Club FM");
    fl.appendChild(home.querySelector(".sn-links").cloneNode(true)); document.body.appendChild(fl);
    fl.offsetHeight;   // laid out hidden first, so it slides in
    return fl;
  }
  function cardOpen() { var c = document.body.classList; return c.contains("sheet") || c.contains("bigcard"); }
  function showFloat() {
    if (!makeFloat() || fl.classList.contains("on")) return;
    fl.classList.add("on"); fl.setAttribute("aria-hidden", "false"); [].forEach.call(fl.querySelectorAll("a"), function (a) { a.tabIndex = 0; });
    document.documentElement.style.setProperty("--snfh", fl.offsetHeight + "px"); document.body.classList.add("snf");
  }
  function hideFloat() {
    if (!fl || !fl.classList.contains("on")) return;
    fl.classList.remove("on"); fl.setAttribute("aria-hidden", "true"); [].forEach.call(fl.querySelectorAll("a"), function (a) { a.tabIndex = -1; });
    document.body.classList.remove("snf");
  }
  var y = scrollY, H = 0, t = 0, last = scrollY, up = false;
  ["wheel", "touchmove", "keydown"].forEach(function (e) { addEventListener(e, function () { t = Date.now(); }, { passive: true }); });
  addEventListener("scroll", function () {
    var h = document.documentElement.scrollHeight, d = scrollY - y, s = scrollY - last;
    var moved = Math.abs(s) > 4, on;
    if (moved) { up = s < 0 && h === H && (up || Date.now() - t < 900); last = scrollY; }
    on = h > innerHeight * 2.5 && scrollY > innerHeight * 1.5 && !cardOpen() && (!phone() || up);
    if (!on || moved || !phone()) showTop(on);            // a page settling by a pixel or two doesn't bring it back
    if (h !== H) { H = h; y = scrollY; return; }          // the page grew under the reader: not their scroll
    if (!home) return;
    var past = home.getBoundingClientRect().bottom < 0;
    if (!phone() || !past || cardOpen()) { hideFloat(); y = scrollY; return; }
    if (d < -12 && Date.now() - t < 600) { showFloat(); y = scrollY; }
    else if (d > 30) { hideFloat(); y = scrollY; }
  }, { passive: true });
})();
