// Getting around, on every page:
//  1. Long static pages on a computer: a Top button once you are well down. The board has none: it lay over the listings.
//  2. Phones and small tablets: the bar along the bottom, or down the side when a
//     phone is turned. Nothing floats over the page: Top is the bar's own lit button, and Recent sales, the price marks,
//     Feedback, the account and the settings are under More.
(function () {
  "use strict";
  var COMPACT = "(max-width:999px),(orientation:landscape) and (max-height:640px) and (max-width:1100px)";
  var reduce = matchMedia("(prefers-reduced-motion: reduce)").matches, small = matchMedia(COMPACT), $ = function (i) { return document.getElementById(i); };
  function up() { window.scrollTo({ top: 0, behavior: reduce ? "auto" : "smooth" }); var n = document.querySelector(".sitenav.sn-pin"); if (n) n.classList.remove("sn-hide"); }
  var top = document.createElement("button"); top.type = "button"; top.className = "sn-top"; top.hidden = true;
  top.setAttribute("aria-label", "Back to the top of the page"); top.innerHTML = '<span aria-hidden="true">↑</span> Top';
  top.addEventListener("click", up); if (!$("tab-prices")) document.body.appendChild(top);
  addEventListener("scroll", function () {
    var c = document.body.classList;
    top.hidden = small.matches || !(document.documentElement.scrollHeight > innerHeight * 2.5 && scrollY > innerHeight * 1.5) || c.contains("sheet") || c.contains("bigcard");
  }, { passive: true });

    //  3. Turning a phone, or opening and closing a folding one, changes the width, and every line above the reader gets
    //     longer or shorter. What they were reading stays where it was on the screen.
  (function () {
    function cardOpen() { var c = document.body.classList; return c.contains("sheet") || c.contains("bigcard"); }
    if (!matchMedia("(pointer: coarse)").matches || !document.elementsFromPoint) return;
    var W = innerWidth, seen = null, busy = 0, wait = 0, run = 0;
    function bar() { var b = 0; [].forEach.call(document.querySelectorAll(".sitenav.sn-pin,#hsearch,.top"), function (e) { var c = getComputedStyle(e), r = e.getBoundingClientRect(); if (/sticky|fixed/.test(c.position) && r.top <= 2 && r.height) b = Math.max(b, r.bottom); }); return b; }
    // where the bars at the bottom begin: the menu, the sales bar, the bar about unsaved changes
    function foot() { var g = innerHeight; [.3, .5].forEach(function (x) { var f = innerHeight; for (var y = innerHeight - 4; y > innerHeight * .35; y -= 6) if (pinned(document.elementFromPoint(innerWidth * x, y))) f = y - 6; g = Math.min(g, f); }); return g; }
    function shown(e) { return e && e.isConnected && e.getClientRects().length > 0; }
    function pinned(e) { for (; e && e !== document.body; e = e.parentElement) if (getComputedStyle(e).position === "fixed") return true; return false; }   // it doesn't move with the page
    // the first thing under the top row that holds words: the finest one, and what is around it in case it goes away
    function note() {
      seen = null; if (cardOpen()) return;
      var b = bar(), a = document.activeElement;
      if (a && /^(INPUT|TEXTAREA|SELECT)$/.test(a.tagName) && !pinned(a)) { var q = a.getBoundingClientRect(); if (q.height && q.top >= b && q.bottom < innerHeight) { seen = { e: a, y: q.top }; return; } }
      if (scrollY < 60) return;
      for (var y = b + 6; y < innerHeight * .8; y += 12) for (var i = 0; i < 3; i++) {
        var e = document.elementFromPoint(innerWidth * [.5, .25, .75][i], y);
        if (!e || e === document.body || e === document.documentElement || e.closest(".sitenav,.sn-top,.playbar,.ptabs") || !(e.textContent || "").trim() || pinned(e)) continue;
        var r = e.getBoundingClientRect(); if (r.height > innerHeight || r.top < b - 4) continue;
        seen = { e: e, y: r.top }; return;
      }
    }
    function back() {
      if (!seen || cardOpen() || window.fmKeepsPlace) return;   // a page that redraws its own list keeps the place by itself
      var e = seen.e; while (e && !shown(e)) e = e.parentElement;
      if (!e || e === document.body) return;
      var q = e.getBoundingClientRect(), d = q.top - Math.max(bar() + 6, Math.min(seen.y, innerHeight * .6, foot() - Math.min(q.height, 90) - 10));
      if (Math.abs(d) > 1) { busy = Date.now(); window.scrollBy({ top: d, behavior: "instant" }); }
    }
    function later() { if (Date.now() - busy < 400 || run) return; clearTimeout(wait); wait = setTimeout(function () { if (innerWidth === W) note(); }, 140); }
    addEventListener("scroll", later, { passive: true }); addEventListener("focusin", later);
    ["touchstart", "wheel", "keydown"].forEach(function (n) { addEventListener(n, function () { clearTimeout(run); run = 0; busy = 0; }, { passive: true }); });
    addEventListener("resize", function () {
      if (innerWidth === W) return;   // a keyboard or a bar of the browser: nothing was laid out anew
      W = innerWidth; clearTimeout(run); clearTimeout(wait); var n = 0;
      (function again() { back(); run = ++n < 12 ? setTimeout(again, n < 5 ? 60 : 150) : 0; })();
    });
  })();

  var bar = document.querySelector(".nb"); if (!bar) return;
  // Larger letters, chosen in the browser: the five names grow with them as far as their places reach, all the same size,
  // and stay whole. Never smaller than at normal size, and at normal size nothing is set or measured.
  if (window.ResizeObserver) (function () {
    var names = [].slice.call(bar.querySelectorAll("a span")), LINE = 13.2, ICON = 27, now = 1, q = 0; if (!names.length) return;
    function fit() {
      q = 0; var box = names[0].parentNode; if (!box.clientWidth) return;
      var own = document.documentElement.classList.contains("tx"); if (own) now = 1;   // the price board on a phone sizes them itself (assets/front.js)
      bar.classList.add("nb-one"); var big = own ? 1 : names[0].getBoundingClientRect().height / now / LINE, f = 1;
      if (big > 1.02) {
        f = Math.min(1, (box.clientHeight - ICON) / (LINE * big));
        names.forEach(function (n) { var on = n.parentNode.hasAttribute("aria-current"); f = Math.min(f, (box.clientWidth - 6) / (n.getBoundingClientRect().width / now * (on ? 1 : 1.04))); });   // the open place is bolder: room for that in each
      }
      var one = big > 1.02 && f * big >= 1; if (big > 1.02) f = Math.max(f, 1 / big); else f = 1;
      bar.classList.toggle("nb-one", one); bar.classList.toggle("nb-big", f < 1); if (Math.abs(f - now) > .01 || f === 1) { now = f; if (f < 1) bar.style.setProperty("--nbf", f.toFixed(3)); else bar.style.removeProperty("--nbf"); }
    }
    var ro = new ResizeObserver(function (e) {
      // a name's own height tells whether the letters are larger; on normal ones this is all that ever happens
      if (!q && (now !== 1 || bar.className !== "nb" || e.some(function (x) { return x.target === names[0] && x.contentRect.height > LINE * 1.02; }))) q = requestAnimationFrame(fit);
    });
    ro.observe(names[0]); ro.observe(bar);
  })();
  var home = !!$("tab-prices"), more = bar.querySelector('[data-nb="more"]'), sheet = null;
  var I = { rank: "M8 4h8v6a4 4 0 01-8 0zM8 6H4c0 3 1.5 5 4 5M16 6h4c0 3-1.5 5-4 5M12 14v4M8 20h8", quest: "M6 3h12v18l-6-4-6 4z", train: "M4 18l5-7 4 4 7-10", earn: "M12 3v18M8 7h6a2.5 2.5 0 010 5h-4a2.5 2.5 0 000 5h6", sales: "M4 6h12M4 12h16M4 18h9", tag: "M4 4h7l9 9-7 7-9-9z", heart: "M12 20s-7-4.500-7-10a4 4 0 017-2.600A4 4 0 0119 10c0 5.500-7 10-7 10z", marks: "M12 17h.01M9 9a3 3 0 116 0c0 2-3 2-3 4", chat: "M4 5h16v11H9l-5 4z", help: "M12 17h.01M9 9a3 3 0 116 0c0 2-3 2-3 4M12 21a9 9 0 100-18 9 9 0 000 18z", user: "M12 12a4 4 0 100-8 4 4 0 000 8zM4 21c1-4 4-6 8-6s7 2 8 6", night: "M20 14a8 8 0 11-10-10 7 7 0 0010 10z", set: "M4 7h10M18 7h2M4 17h2M10 17h10M14 5v4M8 15v4" };
  // the board's own controls do the work, so a phone and a computer always behave the same
  var ACT = {
    sales: function () { var d = $("drawer"); if (d && !d.hidden && !d.classList.contains("open")) $("drawerbtn").click(); },
    marks: function () { var l = $("legendbox"); if (l) { l.classList.add("nbo"); l.classList.remove("closed"); } },
    feedback: function () { $("fbk").click(); },
    account: function () { $("signpill").click(); },
    night: function () { $("m-night").click(); },
    menu: function () { if ($("menu").hidden) $("menubtn").click(); }
  };
  function tiles() {
    var there = home ? function (a) { return a; } : function (a) { return "/#" + a; }, t = [["Quests", "quest", "/quests.html"], ["Training", "train", "/map.html"], ["Earn", "earn", "/contribute.html"], ["Scanner Ranks", "rank", "/ranks/"],
      ["Recent sales", "sales", there("sales")], ["Price marks", "marks", home ? "marks" : "/how-it-works.html"], ["Feedback", "chat", there("feedback")],
      ["Help", "help", "/help/"], ["Sign in", "user", there("account")], ["Settings", "set", there("menu")]];
    // signed in: Earn opens the account page and Sign out is in Settings, so a tile named Account would only be a second way to Earn
    if (home && $("signtxt") && !/sign in/i.test($("signtxt").textContent)) { t = t.filter(function (x) { return x[0] !== "Sign in"; }); t[2][2] += "#earn"; }
    if ($("hdme") && $("hdme").dataset.in) t = t.filter(function (x) { return x[0] !== "Sign in"; });
    if ($("adminpill") || $("hdadm")) t.push(["Admin", "set", "/admin/"]);   // the top row of a phone has no room for it
    if (home) t.splice(t.length - 1, 0, [document.documentElement.getAttribute("data-theme") === "dark" ? "Day mode" : "Night mode", "night", "night"]);
    return t;
  }
  // the menu button of a computer's header opens it too, with what the header itself doesn't show
  var from = more, WIDE = [["Recent sales", "sales", "/#sales"], ["Scanner Ranks", "rank", "/ranks/"], ["All item prices", "tag", "/items/"], ["Market Close", "earn", "/report.html"], ["How prices work", "help", "/how-it-works.html"], ["Add /price to Discord", "chat", "/bot/"], ["Join the Discord", "chat", "https://discord.gg/cXnVBTUUPk"], ["Support on Ko-fi", "heart", "https://ko-fi.com/maplefm"], ["Send feedback", "chat", "/#feedback"], ["Settings", "set", "/#menu"]];
  function shut(back) { if (!sheet) return; sheet.remove(); sheet = null; from.setAttribute("aria-expanded", "false"); if (back) from.focus({ preventScroll: true }); }
  window.FMMORE = function (b) { if (sheet) { shut(true); return; } open(b); };
  function open(b) {
    from = b || more;
    sheet = document.createElement("div"); sheet.className = b ? "nbm hdm" : "nbm"; sheet.setAttribute("role", "dialog"); sheet.setAttribute("aria-label", b ? "Menu" : "More");
    var lp = $("livepill"); if (lp && lp.title) { var p = document.createElement("p"); p.textContent = lp.dataset.age || lp.title.split(". ").pop(); if (lp.classList.contains("stale")) p.className = "stale"; sheet.appendChild(p); }
    // the board's top row holds its own price search; the search of quests, maps and monsters is here
    var ss = home && document.querySelector("header.top .ssf"); if (ss) { ss = ss.cloneNode(true); ss.querySelector("input").placeholder = "Quests, maps, monsters"; ss.addEventListener("submit", function () { shut(); }); sheet.appendChild(ss); }
    (b ? WIDE : tiles()).forEach(function (x) {
      var link = /^(\/|https:)/.test(x[2]), e = document.createElement(link ? "a" : "button"); if (link) { e.href = x[2]; if (location.pathname === x[2]) e.setAttribute("aria-current", "page"); } else e.type = "button";
      e.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="' + I[x[1]] + '"/></svg>'; var s = document.createElement("span"); s.textContent = x[0]; e.appendChild(s);
      // after this tap is over, so the page's own "tap outside closes it" doesn't shut what it opens
      if (!link) e.addEventListener("click", function () { shut(); setTimeout(ACT[x[2]], 0); });
      sheet.appendChild(e);
    });
    bar.parentNode.insertBefore(sheet, bar.nextSibling); from.setAttribute("aria-expanded", "true"); sheet.querySelector("a,button:not(.ssgo)").focus({ preventScroll: true });
  }
  more.addEventListener("click", function (e) { e.preventDefault(); if (sheet) shut(true); else open(); });
  more.addEventListener("keydown", function (e) { if (e.key === " ") { e.preventDefault(); more.click(); } });
  document.addEventListener("click", function (e) {
    if (sheet && !sheet.contains(e.target) && !more.contains(e.target) && !from.contains(e.target)) shut();
    var l = $("legendbox"); if (l && l.classList.contains("nbo") && !e.target.closest(".lg")) l.classList.remove("nbo");
  });
  document.addEventListener("keydown", function (e) { if (e.key !== "Escape") return; shut(true); var l = $("legendbox"); if (l) l.classList.remove("nbo"); });
  // Prices, Deals and My Items are one page: a tap swaps the view, keeps each one's place, and a second tap goes to its top
  bar.addEventListener("click", function (e) {
    var a = e.target.closest("a"); if (!a || a === more || e.metaKey || e.ctrlKey) return; shut();
    var k = a.dataset.nb; if (home && window.FMNAV && k !== "market") { e.preventDefault(); window.FMNAV(k, up); return; }
    if (a.getAttribute("aria-current") === "page" && location.pathname === a.getAttribute("href")) { e.preventDefault(); up(); }
  });
  // computers: the same three places in the top row, on the board itself
  if (home) document.querySelectorAll(".sn-links [data-nb]").forEach(function (a) { a.addEventListener("click", function (e) { if (!window.FMNAV || e.metaKey || e.ctrlKey || e.shiftKey) return; e.preventDefault(); window.FMNAV(a.dataset.nb, up); }); });
  // "/#feedback" and the others, from another page's More
  var h = /^#(sales|feedback|account|menu)$/.exec(location.hash);
  if (home && h) { var n = 0, w = setInterval(function () { var ok = h[1] === "sales" ? $("drawer") && !$("drawer").hidden : $("fbwrap") && !$("fbwrap").hidden; if (ok || ++n > 80) { clearInterval(w); if (ok) { try { history.replaceState(null, "", "/" + location.search); } catch (e) {} ACT[h[1]](); } } }, 150); }
})();
