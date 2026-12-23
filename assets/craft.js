// Crafting recipes (Dec 2026): search, sort, what the materials cost and what the result sells for.
// tools/worldpages.py writes the recipes and both worlds' prices of that moment into the page (#crd) and a plain table for
// readers without scripts. This draws the list over it and then puts today's prices in (assets/fmprice.js fmPrices).
// A price is one of three things and always looks like it: sure ("1,410"), about ("about 1,410": few sales, a reading our
// sources disagree on, or equipment, whose copies differ) or missing ("No price for Dark Crystal"). A missing price is never counted as nothing.
(function () {
  var box = document.getElementById("cr"), src = document.getElementById("crd"), root = document.documentElement;
  if (!box || !src) return;
  var D = JSON.parse(src.textContent), ITEMS = D.i, RECIPES = D.r, WORLDS = ["Windia", "Zenith"];
  var WORLD = window.fmWorld === "Zenith" ? 1 : 0, AT = D.at[WORLD] || 0, OLD = "", READ = 0, ASK = new URLSearchParams(location.search);
  var phone = function () { return innerWidth <= 1000; };
  var esc = function (s) { return String(s).replace(/[&<>"]/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]; }); };
  var num = function (n) { return n.toLocaleString("en-US"); };
  var mz = window.fmPriceMeso, M = function (n) { return '<span class="mz">' + mz(n) + "</span>"; };

  // ---- prices. A row: [typical, sales seen, marks], marks: 1 only asked for, 2 equipment, 4 unscrolled copies,
  // 8 sources disagree, 16 a lead or a rough price. An item's own mark 1: usually sold in bundles
  var PRICES = ITEMS.map(function (x) { return x[4][WORLD]; });
  function grade(i) {
    var p = PRICES[i]; if (!p || !(p[0] > 0)) return [0, "none"];
    if (p[2] & 1) return [0, "ask"];
    if (ITEMS[i][3]) return [0, "stack"];
    if (p[2] & 2 && !(p[2] & 4 && p[1] >= 3)) return [0, "mixed"];
    return [p[0], p[2] & 8 ? "unsure" : p[2] & 16 || p[1] < 3 ? "few" : p[2] & 2 ? "clean" : "ok"];
  }
  function pack(r) {
    var rough = (r.flags || []).some(function (f) { return /^Rough price/.test(f); });
    return r.typ > 0 ? [r.typ, r.salesN || 0, (r.kind !== "sale" ? 1 : 0) | (r.equip ? 2 : 0) | (r.basis === "clean" ? 4 : 0) | (r.check ? 8 : 0) | (r.conf === "lead" || rough ? 16 : 0)] : 0;
  }
  var sure = function (p) { return p[1] === "ok" || p[1] === "clean" || p[1] === "shop"; };
  // what a material costs: from the shop in town where one sells it and players don't ask less. Of equipment any copy may
  // do, and one with worse stats is often cheaper than the unscrolled copies this price is made of: never an exact price
  function buy(i) {
    var p = grade(i), s = ITEMS[i][7]; if (s && !(sure(p) && p[0] < s)) return [s, "shop"];
    return p[1] === "clean" ? [p[0], "any"] : p;
  }
  // what n crafts cost: v the sum of what has a price, no: the materials without one, un: those with an unsure one
  function cost(r, n) {
    var v = (r[4] || 0) * n, no = [], un = [];
    r[3].forEach(function (m) { var p = buy(m[0]); if (!p[0]) no.push(ITEMS[m[0]][0]); else { v += p[0] * m[1] * n; if (!sure(p)) un.push(ITEMS[m[0]][0]); } });
    return { v: v, no: no, un: un };
  }
  function sell(r, n) { var p = grade(r[0]); return { v: sure(p) ? p[0] * r[5] * n : 0, why: p[1] }; }
  var SHORT = { none: "No sales yet", ask: "No sales yet", stack: "Price unclear", mixed: "No unscrolled sales", unsure: "Price unclear", few: "Too few sales" };
  var LONG = { none: "Nobody has been seen selling this.", ask: "It is listed, but no sale has been seen.", stack: "Usually sold in bundles, so the price of one is unclear.", mixed: "Only scrolled or unclear copies have sold.", unsure: "Our sources disagree on this price.", few: "Fewer than three sales seen, or a rough reading.", any: "The price of an unscrolled copy. One with worse stats can cost less." };

  // ---- the recipes: an address for each, by name; a second recipe for the same item gets "-2"
  var BY = {}, KEY = [], AT_KEY = {};
  RECIPES.forEach(function (r, i) { var l = BY[r[0]] = BY[r[0]] || []; l.push(i); KEY[i] = ITEMS[r[0]][2] + (l.length > 1 ? "-" + l.length : ""); AT_KEY[KEY[i]] = i; });
  var S = { prof: box.dataset.p || "", q: ASK.get("q") || "", lv: Math.max(0, +ASK.get("lv") || 0), sort: /^(co|lv)$/.test(ASK.get("s")) ? ASK.get("s") : "se", open: -1, n: 1, max: Math.min(400, Math.max(40, +ASK.get("m") || 40)), pin: -1 };
  var LIST = [], TOUCHED = false;

  function pic(i) { return '<span class="k-sl"><img src="/i/' + ITEMS[i][1] + '.png" alt="" loading="lazy" onerror="this.remove()"></span>'; }
  function link(i) { return ITEMS[i][5] ? '<a href="/item/' + ITEMS[i][2] + '/">' + esc(ITEMS[i][0]) + "</a>" : esc(ITEMS[i][0]); }
  function costHtml(r, n) {
    var c = cost(r, n || 1);
    if (c.no.length) return '<span class="k-np">No price for ' + esc(c.no[0]) + (c.no.length > 1 ? " and " + (c.no.length - 1) + " more" : "") + "</span>";
    return (c.un.length ? '<span class="k-ab">about </span>' : "") + M(c.v);
  }
  function sellHtml(r, n) { var s = sell(r, n || 1); return s.v ? M(s.v) : '<span class="k-np">' + SHORT[s.why] + "</span>"; }

  function pick() {
    var q = S.q.toLowerCase().trim(), has = function (i) { return ITEMS[i][0].toLowerCase().indexOf(q) >= 0; };
    var key = { co: function (r) { var c = cost(r, 1); return c.no.length ? Infinity : c.v; }, se: function (r) { return -sell(r, 1).v; }, lv: function (r) { return r[2]; } }[S.sort];
    return RECIPES.map(function (r, i) { return i; }).filter(function (i) { var r = RECIPES[i]; return (!S.prof || r[1] === S.prof) && (!S.lv || r[2] <= S.lv) && (!q || has(r[0]) || r[3].some(function (m) { return has(m[0]); })); })
      .map(function (i, o) { return [key(RECIPES[i]), o, i]; }).sort(function (a, b) { return a[0] === b[0] ? a[1] - b[1] : a[0] - b[0]; }).map(function (x) { return x[2]; });
  }

  // the cheapest way to make a material instead of buying it: [recipe, cost of one (0 when unknown), "about "]
  function craftIt(i) {
    var best = null; (BY[i] || []).forEach(function (k) { var c = cost(RECIPES[k], 1), e = c.no.length ? 0 : c.v / RECIPES[k][5]; if (!best || e && (!best[1] || e < best[1])) best = [k, e, c.un.length ? "about " : ""]; });
    return best;
  }
  function detail(i, n) {
    var r = RECIPES[i], notes = [], mine = grade(r[0]), makes = r[5] * n;
    var h = '<div class="k-dt"><div class="k-d1"><div class="k-dh"><span role="status" class="k-vh" id="cy"></span><span class="k-hm">How many<span class="k-st"><button type="button" data-n="-1" aria-label="One fewer"' + (n < 2 ? " disabled" : "") + '>−</button><input id="cn" aria-label="How many" inputmode="numeric" autocomplete="off" value="' + n + '"><button type="button" data-n="1" aria-label="One more">+</button></span></span>' + (r[5] > 1 ? '<span class="k-mk">Makes ' + num(makes) + "</span>" : "") + '</div><ul class="k-ml">';
    r[3].forEach(function (m) {
      var p = buy(m[0]), q = m[1] * n, ab = sure(p) ? "" : "about ", own = craftIt(m[0]);
      if (!sure(p)) notes.push("<b>" + esc(ITEMS[m[0]][0]) + ":</b> " + LONG[p[1]]);
      h += "<li>" + pic(m[0]) + '<span class="k-mn">' + link(m[0]) + "<small>" + num(q) + " needed" + (p[0] ? ", " + ab + M(p[0]) + (p[1] === "shop" ? " each in a town shop" : " each") : "") + (own ? ' <button type="button" class="k-tx" data-go="' + own[0] + '">' + (own[1] ? "or craft it for " + own[2] + M(own[1]) : "or craft it") + "</button>" : "") + '</small></span><span class="k-mt">' + (p[0] ? (ab && '<span class="k-ab">about </span>') + M(p[0] * q) : '<span class="k-np">' + SHORT[p[1]] + "</span>") + "</span></li>";
    });
    h += '<li><span class="k-sl fee" aria-hidden="true"></span><span class="k-mn">Crafting fee<small>paid in the game</small></span><span class="k-mt">' + (r[4] ? M(r[4] * n) : "None listed") + "</span></li></ul></div>";
    h += '<div class="k-d2"><div class="k-tt"><span>Materials and fee</span><b>' + costHtml(r, n) + '</b></div><div class="k-tt s"><span>' + (mine[1] === "clean" ? "Unscrolled, it usually sells for" : "Usually sells for") + (makes > 1 && sure(mine) ? " <small>(" + num(makes) + ")</small>" : "") + "</span><b>" + sellHtml(r, n) + "</b></div>";
    if (!sure(mine)) notes.push("<b>" + esc(ITEMS[r[0]][0]) + ":</b> " + LONG[mine[1]]); else if (mine[1] === "clean") notes.push("Your copy can be worth more or less, because its stats vary.");
    if (r[6]) { var cp = buy(r[6][0]); notes.push("<b>Optional:</b> " + esc(ITEMS[r[6][0]][0]) + (r[6][1] > 1 ? " ×" + r[6][1] : "") + " can change the bonus stats" + (cp[0] ? ", about " + M(cp[0] * r[6][1]) : "") + ". Not counted here."); }
    return h + (notes.length ? '<div class="k-nt">' + notes.map(function (x) { return "<p>" + x + "</p>"; }).join("") + "</div>" : "") + (ITEMS[r[0]][5] ? '<a class="cta" href="/item/' + ITEMS[r[0]][2] + '/">Prices of ' + esc(ITEMS[r[0]][0]) + "</a>" : "") + "</div></div>";
  }
  // another amount: only the numbers change, so the keyboard keeps its place
  function amount() {
    var t = document.createElement("div"), o = box.querySelector(".k-dt"), b = o.querySelectorAll("[data-n]"), c = cost(RECIPES[S.open], S.n);
    t.innerHTML = detail(S.open, S.n);
    [".k-ml", ".k-d2", ".k-mk"].forEach(function (q) { var x = o.querySelector(q); if (x) x.innerHTML = t.querySelector(q).innerHTML; });
    document.getElementById("cn").value = S.n;
    if (S.n < 2 && document.activeElement === b[0]) b[1].focus();
    b[0].disabled = S.n < 2;
    document.getElementById("cy").textContent = S.n + ", materials and fee " + (c.no.length ? "unknown" : (c.un.length ? "about " : "") + mz(c.v) + " mesos");
  }
  function row(i) {
    var r = RECIPES[i], on = S.open === i;
    return '<div class="k-rw' + (on ? " on" : "") + '" role="listitem"><button type="button" class="k-rb" data-i="' + i + '" aria-expanded="' + on + '"><span class="k-nm">' + pic(r[0]) + "<span><b>" + esc(ITEMS[r[0]][0]) + "</b><small>" + (S.prof ? "" : r[1] + " ") + "Level " + r[2] + (r[5] > 1 ? " · makes " + r[5] : "") + '</small></span></span><span class="k-ms">'
      + r[3].map(function (m) { return '<span class="k-m1">' + pic(m[0]) + "<span>" + esc(ITEMS[m[0]][0]) + " ×" + m[1] + "</span></span>"; }).join("")
      + '</span><span class="k-fg"><i>Cost </i>' + costHtml(r) + '</span><span class="k-fg s"><i>Sells for </i>' + sellHtml(r) + '</span><span class="k-cv" aria-hidden="true"></span></button>' + (on ? detail(i, S.n) : "") + "</div>";
  }
  // what is searched, sorted and open stays in the address, so Back and a shared link come to the same place
  function keep() {
    var u = new URLSearchParams(location.search), put = function (k, v) { if (v) u.set(k, v); else u.delete(k); };
    put("q", S.q); put("lv", S.lv); put("s", S.sort === "se" ? "" : S.sort); put("m", S.max > 40 ? S.max : ""); put("o", S.open >= 0 ? KEY[S.open] : ""); u = String(u);
    try { history.replaceState(Object.assign({}, history.state, { craft: 1, pin: S.pin >= 0 ? KEY[S.pin] : "" }), "", location.pathname + (u ? "?" + u : "") + location.hash); } catch (e) {}
  }
  function draw(same) {
    if (!same) LIST = pick();
    var L = LIST.slice(), p = L.indexOf(S.pin), all = L.length; if (p > 0) { L.splice(p, 1); L.unshift(S.pin); }   // a link to one recipe shows it first
    var at = L.indexOf(S.open); if (at >= S.max) S.max = Math.ceil((at + 1) / 40) * 40;
    keep();
    document.getElementById("cl").innerHTML = all ? '<div class="k-la" role="list"><div class="k-hd" aria-hidden="true"><span>Makes</span><span>Materials</span><span>Cost</span><span>Sells for</span><span></span></div>' + L.slice(0, S.max).map(row).join("") + "</div>" + (all > S.max ? '<button type="button" class="k-mr" data-more>Show more recipes <small>' + (all - S.max) + " left</small></button>" : "")
      : '<p class="k-none">No recipe matches. <button type="button" class="k-tx" data-clear>Clear the search</button></p>';
    document.getElementById("cc").textContent = all + (all === 1 ? " recipe" : " recipes") + (S.lv ? " up to level " + S.lv : "") + (phone() ? ", " + { se: "highest price first", co: "lowest cost first", lv: "lowest level first" }[S.sort] : "");
  }
  // how old the prices are: until when shops were read (READ), or the day the prices were worked out where that isn't known
  function dated() {
    var p = document.getElementById("cd"), W = WORLDS[WORLD], old = OLD || READ && Date.now() - READ > 3 * 36e5, d = new Date(OLD ? AT : READ || AT);
    var time = d.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" }), day = OLD || READ || AT ? d.toLocaleDateString("en-US", { month: phone() ? "short" : "long", day: "numeric" }) : "";
    var at = d.toDateString() === new Date().toDateString() ? time : day + ", " + time, t = OLD && !AT ? "" : OLD ? day + ", " + time : at;
    p.classList.toggle("k-old", !!old);
    p.textContent = OLD === "failed" ? "Today's " + W + " prices didn't load. " + (t ? "These are from " + t + "." : "") : OLD ? "The newest " + W + " prices we have are from " + t + "."
      : old ? "No " + W + " shops read since " + t + ". Prices may be out of date." : (phone() ? W + " prices" : "Prices") + (READ ? (phone() ? " up to " : " from shops read up to ") + t : day ? " worked out " + day : "");
  }

  // ---- the page
  var profs = {}; RECIPES.forEach(function (r) { profs[r[1]] = 1; }); profs = Object.keys(profs).sort();
  var where = function (p) { var u = new URLSearchParams(location.search); u.delete("o"); u.delete("m"); u = String(u); return "/crafting/" + (p ? p.toLowerCase() + "/" : "") + (u ? "?" + u : ""); };
  var opts = function (l, on) { return l.map(function (x) { return '<option value="' + x[0] + '"' + (String(x[0]) === String(on) ? " selected" : "") + ">" + x[1] + "</option>"; }).join(""); };
  var levels = RECIPES.map(function (r) { return r[2]; }).filter(function (v, i, a) { return a.indexOf(v) === i; }).sort(function (a, b) { return a - b; });
  var worlds = WORLDS.map(function (n, i) { return [i, n]; });
  box.innerHTML = '<div class="k-ch"><div><h1>' + (S.prof ? esc(S.prof) + " recipes" : "Crafting recipes") + '</h1><p class="sub" id="cd" role="status"></p></div><div class="k-sg" role="group" aria-label="World">' + worlds.map(function (w) { return '<button type="button" data-w="' + w[0] + '" aria-pressed="' + (w[0] === WORLD) + '">' + w[1] + "</button>"; }).join("") + "</div></div>"
    + '<div class="k-pf" role="group" aria-label="Profession">' + [""].concat(profs).map(function (p) { return '<a data-p="' + p + '" href="' + esc(where(p)) + '"' + (p === S.prof ? ' aria-current="page"' : "") + ">" + (p || "All") + "</a>"; }).join("") + "</div>"
    + '<div class="k-ct"><span class="fmq"><input id="cq" type="search" placeholder="Find an item or a material" aria-label="Find an item or a material" autocomplete="off" value="' + esc(S.q) + '"><button type="button" class="fmclr" aria-label="Clear the search">Clear</button></span><select id="cp" class="k-ph" aria-label="Profession">' + opts([["", "All professions"]].concat(profs.map(function (p) { return [p, p]; })), S.prof) + '</select><button type="button" id="cf" class="k-ph" aria-expanded="false" aria-controls="cx">Filter</button><div id="cx" class="k-x"><label class="k-ph">World<select id="cw">' + opts(worlds, WORLD) + '</select></label><label>Crafting level<select id="cv">' + opts([[0, "Any"]].concat(levels.map(function (n) { return [n, n]; })), S.lv) + '</select></label><label>Sort<select id="cs">' + opts([["se", "Sells for most"], ["co", "Costs least"], ["lv", "Lowest level"]], S.sort) + '</select></label></div><span id="cc" role="status"></span></div><div id="cl"></div>';
  var linked = AT_KEY[ASK.get("o")];
  if (linked !== undefined) { S.open = linked; var st = history.state; S.pin = st && st.craft ? (AT_KEY[st.pin] === undefined ? -1 : AT_KEY[st.pin]) : linked; }
  dated(); draw();
  root.classList.remove("cr-wait");
  var tabs = box.querySelector(".k-pf"), cur = tabs.querySelector("[aria-current]"); tabs.scrollLeft = cur.offsetLeft - tabs.offsetLeft - (tabs.clientWidth - cur.offsetWidth) / 2;

  // the other world: saved as the visitor's choice, like everywhere on the site. Where nothing can be saved, the address says it
  function world(i) {
    var u = new URL(location.href), kept = false; u.searchParams.delete("w");
    try { localStorage.setItem("fm-world", WORLDS[i]); kept = localStorage.getItem("fm-world") === WORLDS[i]; } catch (e) {}
    if (!kept) u.searchParams.set("w", WORLDS[i].toLowerCase());
    if (u.href === location.href) location.reload(); else location.href = u.href;
  }
  function clear() { S.q = ""; document.getElementById("cq").value = ""; S.lv = 0; document.getElementById("cv").value = 0; }
  box.addEventListener("input", function (e) { if (e.target.id !== "cq") return; TOUCHED = true; S.q = e.target.value; S.max = 40; S.pin = -1; draw(); });
  box.addEventListener("change", function (e) {
    var t = e.target; TOUCHED = true;
    if (t.id === "cw") return world(+t.value);
    if (t.id === "cp") { location.href = where(t.value); return; }
    if (t.id === "cn") { S.n = Math.min(999, Math.max(1, parseInt(t.value, 10) || 1)); amount(); return; }
    if (t.id === "cv") { S.lv = +t.value; S.max = 40; } else if (t.id === "cs") S.sort = t.value; else return;
    S.pin = -1; draw();
  });
  box.addEventListener("click", function (e) {
    var a = e.target.closest(".k-pf a"); if (a) { a.href = where(a.dataset.p); return; }   // the search goes along
    var b = e.target.closest("button"); if (!b || b.classList.contains("fmclr")) return; var k = b.dataset, to = null; TOUCHED = true;
    if (k.w) return world(+k.w);
    if (k.n) { S.n = Math.min(999, Math.max(1, S.n + +k.n)); amount(); return; }
    if (b.id === "cf") { b.setAttribute("aria-expanded", document.getElementById("cx").classList.toggle("on")); return; }
    if ("more" in k) { var was = S.max; S.max += 40; draw(true); var nx = box.querySelectorAll(".k-rb")[was]; if (nx) nx.focus({ preventScroll: true }); return; }
    if ("clear" in k) { clear(); draw(); document.getElementById("cq").focus(); return; }
    if (k.i) { S.open = S.open === +k.i ? -1 : +k.i; S.n = 1; draw(true); to = k.i; }
    else if (k.go) {
      S.open = +k.go; S.n = 1; var r = RECIPES[S.open];
      if (LIST.indexOf(S.open) < 0) { if (r[1] !== S.prof) S.prof = ""; clear(); draw(); } else draw(true);
      to = k.go;
    } else return;
    var f = box.querySelector('.k-rb[data-i="' + to + '"]'); if (f) f.focus({ preventScroll: true });
    if (k.go) (box.querySelector(".k-rw.on") || box).scrollIntoView({ block: "center" });
  });

  // ---- today's prices. They come a moment after the page: someone already reading keeps the order they see
  function fresh(j) {
    var by = {}, moved = false; j.rows.forEach(function (r) { if (r && r.item) by[r.item] = r; });
    ITEMS.forEach(function (x, i) {
      var r = by[x[6] || x[0]], p = r ? pack(r) : 0; if (r && r.ub) x[3] = 1;
      if (String(p) !== String(PRICES[i])) { PRICES[i] = p; moved = true; }
    });
    AT = +j.at || AT; OLD = Date.now() - AT > 3 * 36e5 ? "old" : ""; dated();
    if (!moved) return;
    var a = document.activeElement, i = a && a.dataset && a.dataset.i, d = box.querySelector(".k-dt");
    if (d && d.contains(a)) {   // inside an open recipe: the numbers change, the place and what is being typed stay
      var stops = function () { return [].slice.call(d.querySelectorAll("a,button,input")); }, at = stops().indexOf(a), v = a.value;
      amount(); rows(); if (a.id === "cn") a.value = v; if (!d.contains(document.activeElement) && stops()[at]) stops()[at].focus({ preventScroll: true });
      return;
    }
    draw(TOUCHED || scrollY > 200);
    if (i) { var f = box.querySelector('.k-rb[data-i="' + i + '"]'); if (f) f.focus({ preventScroll: true }); }
  }
  function rows() { box.querySelectorAll(".k-rb").forEach(function (b) { var f = b.querySelectorAll(".k-fg"), r = RECIPES[+b.dataset.i]; f[0].innerHTML = "<i>Cost </i>" + costHtml(r); f[1].innerHTML = "<i>Sells for </i>" + sellHtml(r); }); }
  var done = false, end = function () { if (!done) { done = true; OLD = "failed"; dated(); } }, timer = setTimeout(end, 12000);
  // when each Windia shop spot was last read (tools/pulse.py, 30 minutes behind on purpose); Zenith has no such file
  if (!WORLD) fetch("https://raw.githubusercontent.com/maplefm/maplefm.github.io/live/data/covnow.json", { cache: "no-cache" }).then(function (r) { if (!r.ok) throw 0; return r.json(); }).then(function (j) {
    if (j.world === "Windia" && j.last) READ = 1000 * Object.keys(j.last).reduce(function (a, k) { return Math.max(a, +j.last[k] || 0); }, 0); dated();
  }).catch(function () {});
  window.fmPrices().then(function (j) { if (!j || !j.rows) throw 0; done = true; clearTimeout(timer); fresh(j); }).catch(function () { clearTimeout(timer); end(); });
})();
