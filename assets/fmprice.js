// FM prices on quest and crafting lists: every price says what it is ("about 200 each on the FM, 2,000 for all 10")
// and is today's, swapped in from the board when the page opens. A page built earlier keeps its numbers until then.
// Markup: <span class="fp" data-fmi="Item name" data-fmq="10">...</span>
// One world a page (Dec 22 2026): each world has its own market, and the pages are built with Windia's prices. A visitor
// who picked Zenith gets Zenith's prices, never Windia's in their place, and every price says which world it is from.
(function () {
  // the picked world, read the way the price board and the item card read it: this visit's address, then the saved choice.
  // A page whose other numbers are all one world's says so in its markup (data-fmworld), and keeps to it.
  var own = document.querySelector("[data-fmworld]"), FIXED = own ? own.dataset.fmworld : "";
  function world() {
    if (FIXED) return FIXED;
    try { var m = /[?&]w=([a-z]+)/i.exec(location.search); return String(m ? m[1] : localStorage.getItem("fm-world") || "").toLowerCase() === "zenith" ? "Zenith" : "Windia"; } catch (e) { return "Windia"; }
  }
  var WORLD = world(), HOME = WORLD === "Windia";
  window.fmWorld = WORLD;
  window.fmPriceFile = "summary-" + (HOME ? "" : WORLD.toLowerCase() + "-") + "public.json";
  // this world's prices: the small file first, the whole public summary only when that one can't be
  // had. A page with its own loader hands it over: get(address, tries)
  window.fmPrices = function (get) {
    var data = "https://raw.githubusercontent.com/maplefm/maplefm.github.io/live/data/", m5 = "?m=" + Math.floor(Date.now() / 3e5);
    get = get || function (u) { return fetch(u).then(function (r) { if (!r.ok) throw 0; return r.json(); }); };
    return get(data + "prices-" + WORLD.toLowerCase() + ".json" + m5, 1).then(function (j) { if (!j || !j.rows) throw 0; return j; }).catch(function () { return get(data + window.fmPriceFile + m5, 2); });
  };
  // the world changed in another tab, or before coming Back to a page the browser kept: load the page again, so its
  // prices, totals and best maps are never part one world's and part the other's
  function again() { if (world() !== WORLD) location.reload(); }
  window.addEventListener("pageshow", function (e) { if (e.persisted) again(); });
  window.addEventListener("storage", function (e) { if (e.key === "fm-world") again(); });
  function meso(n) {
    var f = function (x, d) { return x.toFixed(d).replace(/(\.\d*?)0+$/, "$1").replace(/\.$/, ""); };
    if (n >= 999.5e6) return f(n / 1e9, 2) + "B";
    if (n >= 999.5e3) return f(n / 1e6, n >= 9.95e6 ? 1 : 2) + "M";
    if (n >= 1e4) return f(n / 1e3, n >= 99.95e3 ? 0 : 1) + "K";
    return n >= 10 ? Math.round(n).toLocaleString("en-US") : f(n, 2);
  }
  // one rule for every list: the price each, then the total when there's more than one
  function fill(e, each) {
    var q = +e.dataset.fmq || 1; e.textContent = "";
    if (!(each > 0)) { e.appendChild(document.createTextNode("not seen on the " + WORLD + " FM yet")); e.classList.add("fpn"); return; }
    e.classList.remove("fpn");
    e.appendChild(document.createTextNode("about ")); var b = document.createElement("b"); b.className = "mz"; b.textContent = meso(each); e.appendChild(b);
    e.appendChild(document.createTextNode((q > 1 ? " each" : "") + " on the " + WORLD + " FM" + (q > 1 ? ", " : "")));
    if (q > 1) { var t = document.createElement("b"); t.className = "mz"; t.textContent = meso(each * q); e.appendChild(t); e.appendChild(document.createTextNode(" for all " + q.toLocaleString("en-US"))); }
  }
  window.fmPriceFill = fill;
  window.fmPriceMeso = meso;
  var els = document.querySelectorAll("[data-fmi]"); if (!els.length) return;
  // Freshness (Dec 20 2026, quest page incident): the page is built with the board's prices of that moment. If today's
  // can't be loaded (live data host down, slow or blocked) the built ones stay, and the note says how old they are
  // instead of calling them today's. A price the live board no longer has keeps its built value, marked as older.
  var notes = document.querySelectorAll(".fpnote");
  var builtAt = 0; notes.forEach(function (n) { builtAt = builtAt || +n.dataset.at || 0; });
  var STALE = 3 * 36e5;   // live data older than this isn't called today's
  function when(ms) { return new Date(ms).toLocaleString([], { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }); }
  // every block of the page that shows prices gets the note when it matters (on phones each block is its own tab)
  function ensureNotes() {
    els.forEach(function (e) {
      var box = e.closest("[data-tab], section"), tb = !box && e.closest("table");
      if (tb) box = tb.parentNode;   // a table of prices says it once, above the table, not under every row
      box = box || e.parentNode;
      if (box.querySelector(".fpnote")) return;
      var p = document.createElement("p"); p.className = "note fpnote";
      if (tb) box.insertBefore(p, tb); else box.appendChild(p);
    });
    notes = document.querySelectorAll(".fpnote");
  }
  function say(text, old) {
    if (old) ensureNotes();
    notes.forEach(function (n) {
      n.textContent = text;
      if (old) { n.classList.add("fpold"); n.style.color = "var(--warn,#8a5a00)"; n.style.fontWeight = "600"; } else { n.classList.remove("fpold"); n.style.color = ""; n.style.fontWeight = ""; }
    });
  }
  function unsaid(text) { els.forEach(function (e) { e.textContent = text; e.classList.add("fpn"); }); }
  // the lines that add prices up ("Buy it all on the Free Market: about ..."): the world by name, and none without a price
  var tots = document.querySelectorAll("[data-fmtot]");
  tots.forEach(function (t) {
    [].forEach.call(t.childNodes, function (n) { if (n.nodeType === 3) n.nodeValue = n.nodeValue.replace(/on the (Windia )?Free Market/, "on the " + WORLD + " Free Market"); });
    if (!HOME) t.hidden = true;
  });
  if (!HOME) { unsaid("…"); say("Loading " + WORLD + "'s prices…", false); }   // the built prices are Windia's: off the page before anything loads
  document.documentElement.classList.remove("fm-ow");   // tools/worldpages.py OTHER_WORLD hid them until here
  function fallback() {
    if (!HOME) { unsaid(WORLD + " price didn't load"); say("Couldn't load " + WORLD + "'s FM prices just now. Reload to try again.", true); return; }
    say("Couldn't load today's FM prices just now, so these are Windia's " + (builtAt ? "from " + when(builtAt) + ", when this page was built" : "from when this page was built, and may be out of date") + ". Reload to try again.", true);
  }
  var done = false, timer = setTimeout(function () { if (!done) { done = true; fallback(); } }, 12000);
  window.fmPrices().then(function (s) {
      if (done) return; done = true; clearTimeout(timer);
      if (!s || !s.rows) { fallback(); return; }
      var P = {}; s.rows.forEach(function (r) { if (r && r.item && r.typ) P[r.item] = r.typ; });
      var older = 0;
      els.forEach(function (e) {
        if (P[e.dataset.fmi]) fill(e, P[e.dataset.fmi]);
        else if (!HOME) fill(e, 0);
        else if (!e.classList.contains("fpn")) {   // the built price stays, but it isn't today's
          older++; var o = document.createElement("small"); o.className = "fpo";
          o.textContent = builtAt ? " (price from " + when(builtAt) + ")" : " (older price)"; e.appendChild(o);
        }
      });
      // a list's total ("Buy it all") follows the same prices
      tots.forEach(function (t) {
        var all = true, sum = 0; JSON.parse(t.dataset.fmtot).forEach(function (x) { if (P[x[0]]) sum += P[x[0]] * x[1]; else all = false; });
        if (sum) { var b = t.querySelector("b"); if (b) { b.textContent = (all ? "about " : "at least "); var z = document.createElement("span"); z.className = "mz"; z.textContent = meso(sum); b.appendChild(z); } t.hidden = false; }
      });
      var at = +s.at || 0, fresh = at && Date.now() - at < STALE;
      if (fresh) say(WORLD + " FM prices change with the market; these are today's, as of " + when(at) + "." + (older ? " Items marked with a date weren't on the board today." : ""), false);
      else say(WORLD + " FM prices change with the market. The newest we have are from " + (at ? when(at) : "an unknown time") + ", so they may be out of date.", true);
    }).catch(function () { if (!done) { done = true; clearTimeout(timer); fallback(); } });
})();
