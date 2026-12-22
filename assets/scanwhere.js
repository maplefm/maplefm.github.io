// "Where to scan now" on the Earn page (CF-039 F1d, review branch). The same three views as the price list's
// coverage window, next to the setup steps:
//   Most needed this hour and Gaps by hour: data/covhours.json (Windia, last 7 days, spots and counts only).
//   Coverage map and Cold rooms: when each Free Market room and channel was last read, from the public board the
//   price list loads (api /data/snap). That board is large, so it is only fetched once the map is open and on screen,
//   and a helper worker reads just the room, channel, time and chat columns, so the page never freezes.
// Reads the saved world (fm-world) and never writes anything.
(function () {
  "use strict";
  var LIVE = "https://raw.githubusercontent.com/maplefm/maplefm.github.io/live/";
  var API = window.FM_SNAP_API || "https://api.maplefm.gg";
  var ROOMS = 20, CHANS = 40, H = 3600e3, DAY = 24 * H;
  function $(id) { return document.getElementById(id); }
  function el(tag, cls, txt) { var e = document.createElement(tag); if (cls) e.className = cls; if (txt != null) e.textContent = txt; return e; }
  function ago(t) { var m = Math.round((Date.now() - t) / 60e3); return m < 60 ? m + "m ago" : m < 1440 ? Math.round(m / 60) + "h ago" : Math.round(m / 1440) + "d ago"; }
  function world() { try { var w = localStorage.getItem("fm-world"); w = w ? w.charAt(0).toUpperCase() + w.slice(1).toLowerCase() : "Windia"; return w === "Zenith" ? "Zenith" : "Windia"; } catch (e) { return "Windia"; } }
  function etHour() { try { return +new Intl.DateTimeFormat("en-US", { timeZone: "America/Detroit", hour: "numeric", hour12: false }).format(new Date()) % 24; } catch (e) { return new Date().getHours(); } }

  // ---- the last 7 days by hour: the same rules as the price list's window (board.js coverageHours)
  function hours(j) {
    var hr = $("wh-hr"), bars = $("wh-hrs"); hr.textContent = ""; bars.textContent = "";
    if (!j || !j.spots) { hr.appendChild(el("span", "", "Not available right now. Try again later.")); $("wh-hrsbox").hidden = true; return; }
    var h = etHour(), n = (j.days || []).length || 7, ks = Object.keys(j.spots);
    var gaps = ks.map(function (k) { var s = j.spots[k]; return { k: k, m: s.m[h], e: s.e[h] }; })
      .filter(function (g) { return g.m >= Math.max(3, n - 2) && g.e >= 1; })
      .sort(function (a, b) { return b.m * b.e - a.m * a.e; }).slice(0, 12);
    gaps.forEach(function (g) { var p = g.k.split("|"); hr.appendChild(el("span", g.m === n ? "hot" : "", "FM" + p[0] + " ch " + p[1] + " · " + Math.round(g.e) + " shops")); });
    if (!gaps.length) hr.appendChild(el("span", "", "Every busy spot is usually read at this hour."));
    for (var x = 0; x < 24; x++) {
      var tot = 0, miss = 0; ks.forEach(function (k) { var s = j.spots[k]; tot += s.e[x] * n; miss += s.e[x] * s.m[x]; });
      var pct = tot ? miss / tot : 0, b = el("i", x === h ? "now" : ""); b.style.height = Math.max(3, Math.round(pct * 100)) + "%";
      b.title = (x % 12 || 12) + (x < 12 ? " AM" : " PM") + ": " + Math.round(pct * 100) + "% of busy spots unread"; bars.appendChild(b);
    }
    $("wh-hrsnow").textContent = "Now: " + ((h % 12) || 12) + (h < 12 ? " AM" : " PM") + " Eastern, the red bar.";
  }

  // ---- the map: last read time of each room and channel. Runs in a helper worker; only 800 numbers come back.
  // the board's column format (board.js snapDecodeGen), reading only r, c, t and chat
  function col(j, k) {
    var c = j.cols[k], n = j.n, kind = j.kinds[k], w = j.words[k], out = new Array(n), i, v;
    if (!c) return out;
    function val(v) { return kind === "w" ? w[v - 1] : kind === "t" ? j.T - v * 1000 : v; }
    if (c.g) { var at = -1; for (i = 0; i < c.g.length; i++) { at += c.g[i]; out[at] = val(c.v[i]); } return out; }
    for (i = 0; i < n; i++) { v = c[i]; if (kind === "t") out[i] = j.T - v * 1000; else if (v) out[i] = val(v); }
    return out;
  }
  function lastRead(j) {
    if (!j || (j.v !== 2 && j.v !== 3) || !j.cols || !j.n) throw new Error("unknown board format");
    var R = col(j, "r"), C = col(j, "c"), T = col(j, "t"), X = col(j, "chat"), last = {};
    for (var i = 0; i < j.n; i++) {
      if (X[i] || !R[i] || !C[i]) continue;
      var m = /^FM(\d+)$/.exec(R[i]); if (!m) continue;
      var k = +m[1] + "|" + C[i]; if (!last[k] || T[i] > last[k]) last[k] = T[i];
    }
    return last;
  }
  window.fmWhereLastRead = lastRead;   // tests compare it with the price list's own decoder
  var WSRC = col.toString() + "\n" + lastRead.toString() + "\nonmessage = function (ev) { fetch(ev.data.url).then(function (r) { if (!r.ok) throw new Error('http ' + r.status); return r.json(); })" +
    ".then(function (j) { postMessage({ last: lastRead(j) }); }).catch(function (e) { postMessage({ err: String(e && e.message || e) }); }); };";

  if (!document.getElementById("where")) return;   // the decoder above is also used by the tests on other pages
  fetch(LIVE + "data/covhours.json", { cache: "no-cache" }).then(function (r) { if (!r.ok) throw 0; return r.json(); }).then(hours, function () { hours(null); });
  var asked = false;
  function loadMap() {
    if (asked) return; asked = true;
    var w = world(), url = API + "/data/snap" + (w === "Zenith" ? "?w=zenith" : "");
    $("wh-mapsub").textContent = "Loading " + w + "…";
    var done = function (m) { if (m.err || !m.last) fail(); else draw(m.last, w); };
    try {
      var wk = new Worker(URL.createObjectURL(new Blob([WSRC], { type: "text/javascript" })));
      wk.onmessage = function (e) { done(e.data); wk.terminate(); }; wk.onerror = function () { fail(); wk.terminate(); };
      wk.postMessage({ url: url });
    } catch (e) { fail(); }
  }
  function fail() {
    asked = false;
    var s = $("wh-mapsub"); s.textContent = "The map couldn't load. ";
    var b = el("button", "btnx ghost", "Try again"); b.type = "button"; b.onclick = loadMap; s.appendChild(b);
    $("wh-cold").textContent = "";
  }
  function draw(last, w) {
    var now = Date.now(), g = $("wh-grid"); g.textContent = ""; g.style.gridTemplateColumns = "34px repeat(" + ROOMS + ", minmax(10px, 1fr))";
    g.appendChild(el("div", "h fm", "FM")); for (var r = 1; r <= ROOMS; r++) g.appendChild(el("div", "h" + (r % 5 === 0 && r < ROOMS ? " g5" : ""), String(r)));
    var cold = [], warm = 0;
    for (var ch = 1; ch <= CHANS; ch++) {
      g.appendChild(el("div", "r", "ch " + ch));
      for (var rm = 1; rm <= ROOMS; rm++) {
        var t = last[rm + "|" + ch] || 0, age = t ? now - t : Infinity, cls = age < H ? "c3" : age < 6 * H ? "c2" : age < DAY ? "c1" : "c0";
        var c = el("div", "c " + cls + (rm % 5 === 0 && rm < ROOMS ? " g5" : "")); c.title = "Free Market " + rm + ", channel " + ch + (t && age < DAY ? ": read " + ago(t) : ": not read in the last day"); g.appendChild(c);
        if (cls === "c0") cold.push([rm, ch, t]); else warm++;
      }
    }
    g.setAttribute("aria-label", w + ": " + warm + " of " + ROOMS * CHANS + " spots read in the last day");
    $("wh-mapsub").textContent = w + ": " + warm + " of " + ROOMS * CHANS + " spots read in the last day.";
    $("wh-count").textContent = warm + " of " + ROOMS * CHANS + " read today";
    var cl = $("wh-cold"); cl.textContent = "";
    var byRoom = {}; cold.forEach(function (x) { (byRoom[x[0]] || (byRoom[x[0]] = [])).push(x); });
    var chips = [];
    Object.keys(byRoom).forEach(function (rm) { var xs = byRoom[rm]; if (xs.length === CHANS) chips.push({ t: "FM" + rm + " · every channel", hot: true, k: 0 }); else xs.slice(0, 6).forEach(function (x) { chips.push({ t: "FM" + x[0] + " ch " + x[1] + (x[2] ? " · " + ago(x[2]) : ""), hot: !x[2], k: x[2] || 0 }); }); });
    chips.sort(function (a, b) { return a.k - b.k; }).slice(0, 40).forEach(function (c) { cl.appendChild(el("span", c.hot ? "hot" : "", c.t)); });
    if (!cold.length) cl.appendChild(el("span", "", "Everything has been read in the last day."));
  }

  // open on computers, closed on phones until tapped; load only once open and near the screen
  var mapBox = $("wh-mapbox");
  if (window.matchMedia && window.matchMedia("(min-width: 900px)").matches) mapBox.open = true;
  var near = false;
  function maybe() { if (mapBox.open && near) loadMap(); }
  mapBox.addEventListener("toggle", maybe);
  if ("IntersectionObserver" in window) new IntersectionObserver(function (es) { if (es.some(function (e) { return e.isIntersecting; })) { near = true; maybe(); } }, { rootMargin: "400px" }).observe(mapBox);
  else { near = true; maybe(); }
  // a link to a fold on Earn (#pay, #safety, #update, #wall, #where-map) opens it, so a help search lands on the answer
  function openTarget() {
    var id = location.hash.slice(1); if (id === "where-map") id = "wh-mapbox";
    var t = id && /^[\w-]+$/.test(id) && document.getElementById(id);
    if (t && t.tagName === "DETAILS" && !t.open) { t.open = true; t.scrollIntoView(); }
  }
  openTarget(); window.addEventListener("hashchange", openTarget);
})();
