// Your path through the guide pages: open a quest, click to an item, a monster, a map, and a bar under the menu shows
// where you started and each step since, every one a link. Coming from anywhere else (the board, a list, a search,
// Google) starts a new path. Kept for this tab only (sessionStorage).
(function () {
  var DETAIL = /^\/(item|quest|monster|map|crafting|guides)\/[^/]+\/$/;
  var here = location.pathname;
  // A link that opened the other world (?w=zenith, from Discord say) keeps it from page to page: without this the next
  // page went back to the saved world's prices. Only while it differs from the saved one, and never over a link that
  // names a world itself.
  (function () {
    var w = (/[?&]w=(windia|zenith)\b/i.exec(location.search) || [])[1], mine = "";
    try { mine = localStorage.getItem("fm-world") || "Windia"; } catch (e) {}
    if (!w || w.toLowerCase() === mine.toLowerCase()) return;
    function keep(e) {
      var a = e.target && e.target.closest && e.target.closest("a[href]"); if (!a) return;
      var u; try { u = new URL(a.href); } catch (x) { return; }
      if (u.origin !== location.origin || u.searchParams.has("w") || (u.pathname === here && u.hash) || !/(^|\/)([^/.]*|[^/]+\.html)$/.test(u.pathname)) return;
      u.searchParams.set("w", w.toLowerCase()); a.href = u.pathname + u.search + u.hash;
    }
    ["pointerdown", "keydown", "click"].forEach(function (t) { document.addEventListener(t, keep, true); });
  })();
  if (!DETAIL.test(here)) return;
  var title = (document.querySelector("h1") || {}).textContent || document.title.split(" · ")[0];
  title = String(title).replace(/\s+price$/i, "").trim();
  var kind = here.split("/")[1], KIND = { item: "Item", quest: "Quest", monster: "Monster", map: "Map", crafting: "Crafting", guides: "Guide" };
  var trail = [];
  try { trail = JSON.parse(sessionStorage.getItem("fm-trail") || "[]") || []; } catch (e) {}
  var from = "";
  try { var r = new URL(document.referrer); if (r.origin === location.origin) from = r.pathname; } catch (e) {}
  var at = -1; trail.forEach(function (s, i) { if (s.u === here) at = i; });
  if (at >= 0) trail = trail.slice(0, at + 1);                                   // back to a step: drop what came after it
  else if (from && DETAIL.test(from) && trail.length && trail[trail.length - 1].u === from) trail.push({ u: here, t: title, k: kind });
  else trail = [{ u: here, t: title, k: kind }];                                // a fresh start
  if (trail.length > 12) trail = [trail[0]].concat(trail.slice(-11));           // the start always stays
  try { sessionStorage.setItem("fm-trail", JSON.stringify(trail)); } catch (e) {}
  if (trail.length < 2) {
    // came from a list or a tool page: the chip goes back there, with its filters, instead of to the section list
    var LIST = { "/map.html": "Where to Train", "/quests.html": "Quest Log", "/": "Prices", "/maps/": "Maps", "/monsters/": "Monsters",
                 "/quests/": "All Quests", "/training/": "Training Guides", "/crafting/": "Crafting", "/items/": "All Items", "/market.html": "Player Market" };
    var c0 = document.querySelector("main .backchip"), rf = null;
    try { rf = new URL(document.referrer); } catch (e) {}
    if (c0 && rf && rf.origin === location.origin && LIST[rf.pathname]) { c0.href = rf.pathname + rf.search; c0.innerHTML = ""; c0.appendChild(Object.assign(document.createElement("span"), { className: "bk", textContent: "Back to " })); c0.appendChild(document.createTextNode(LIST[rf.pathname])); }
    return;
  }
  // one back chip (design D, Dec 3 2026): it goes to the page you came from. The full path bar is gone.
  var prev = trail[trail.length - 2];
  var chip = document.querySelector("main .backchip");
  if (!chip) {
    var row = document.createElement("nav"); row.className = "backrow"; row.setAttribute("aria-label", "Back");
    chip = document.createElement("a"); chip.className = "backchip"; row.appendChild(chip);
    var line = document.querySelector("main .hd-2"), after = document.querySelector("main .crumbs") || line || document.querySelector("main .sitenav");
    if (!after || !after.parentNode) return;
    if (after === line && !line.querySelector(".playbar")) line.insertBefore(row, line.firstChild);      // beside the search, under the header
    else after.parentNode.insertBefore(row, after.nextSibling);
  }
  chip.href = prev.u; chip.innerHTML = ""; chip.appendChild(Object.assign(document.createElement("span"), { className: "bk", textContent: "Back to " })); chip.appendChild(document.createTextNode(prev.t));
  chip.title = "The " + (KIND[prev.k] || "page").toLowerCase() + " you came from";
})();
