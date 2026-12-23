// "Where to scan now" on the Earn page (CF-039 F1d, review branch). The price list's coverage window, next to the setup
// steps, with what pays first:
//   Cold rooms (unread for a day; sales there earn the cold-room bounty) and the coverage map: data/covnow.json, when
//   each Windia spot was last read (tools/pulse.py; spot and time only, held back 30 minutes). About 10 KB.
//   For Zenith, or when that file is missing, the same is read from the public board the price list loads
//   (api /data/snap), only once asked for, in a helper worker.
//   Usually missed at this hour and Gaps by hour: data/covhours.json (Windia, last 7 days). These spots pay the
//   normal rate (the busy-hour bonus ended Nov 30 2026), so they come second.
// Reads the saved world (fm-world) and never writes anything.
(function () {
  "use strict";
  var LIVE = "https://raw.githubusercontent.com/maplefm/maplefm.github.io/live/";
  var API = window.FM_SNAP_API || "https://api.maplefm.gg";
  var ROOMS = 20, CHANS = 40, H = 3600e3, DAY = 24 * H;
  function $(id) { return document.getElementById(id); }
  function el(tag, cls, txt) { var e = document.createElement(tag); if (cls) e.className = cls; if (txt != null) e.textContent = txt; return e; }
  // a device clock that runs behind would make a time look like it's in the future: that reads "just now"
  function ago(t) { var m = Math.round((Date.now() - t) / 60e3); return m < 1 ? "just now" : m < 60 ? m + "m ago" : m < 1440 ? Math.round(m / 60) + "h ago" : Math.round(m / 1440) + "d ago"; }
  function world() { try { var w = localStorage.getItem("fm-world"); w = w ? w.charAt(0).toUpperCase() + w.slice(1).toLowerCase() : "Windia"; return w === "Zenith" ? "Zenith" : "Windia"; } catch (e) { return "Windia"; } }
  // a clock time in Eastern, as the rest of the site says times
  function etTime(t) { try { return new Date(t).toLocaleTimeString("en-US", { timeZone: "America/Detroit", hour: "numeric", minute: "2-digit" }) + " Eastern"; } catch (e) { return new Date(t).toLocaleTimeString(); } }
  // read times are never shown fresher than 30 minutes, whichever file they come from (owner decision, Dec 23 2026)
  var HOLD = 30 * 60e3;
  function ageLine(asof) {
    var old = Date.now() - asof;
    return "As of " + etTime(asof) + (old > 3 * 3600e3 ? ", " + ago(asof) + ": newer reads haven't arrived, so this may be out of date" : "") + ". Read times show at least 30 minutes late.";
  }
  function etHour() { try { return +new Intl.DateTimeFormat("en-US", { timeZone: "America/Detroit", hour: "numeric", hour12: false }).format(new Date()) % 24; } catch (e) { return new Date().getHours(); } }

  // ---- the last 7 days by hour: the same rules as the price list's window (board.js coverageHours)
  function hours(j) {
    var hr = $("wh-hr"), bars = $("wh-hrs"); hr.textContent = ""; bars.textContent = "";
    if (!j || !j.spots) { hr.appendChild(el("span", "msg", "Not available right now. It comes back by itself when the page is opened again.")); $("wh-hrsbox").hidden = true; return; }
    var h = etHour(), n = (j.days || []).length || 7, ks = Object.keys(j.spots);
    if (j.updated) { var up = "Updated " + ago(j.updated * 1000) + "."; $("wh-hrage").textContent = up; $("wh-hrage").style.visibility = "visible"; $("wh-hrsage").textContent = up; }
    var gaps = ks.map(function (k) { var s = j.spots[k]; return { k: k, m: s.m[h], e: s.e[h] }; })
      .filter(function (g) { return g.m >= Math.max(3, n - 2) && g.e >= 1; })
      .sort(function (a, b) { return b.m * b.e - a.m * a.e; }).slice(0, 12);
    gaps.forEach(function (g) { var p = g.k.split("|"); hr.appendChild(el("span", g.m === n ? "hot" : "", "FM" + p[0] + " ch " + p[1] + " · ~" + Math.round(g.e) + " shops")); });
    if (!gaps.length) hr.appendChild(el("span", "msg", "Every busy spot is usually read at this hour."));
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
    ".then(function (j) { var last = lastRead(j), newest = 0; for (var k in last) if (last[k] > newest) newest = last[k]; postMessage({ last: last, at: +j.at || 0, newest: newest }); }).catch(function (e) { postMessage({ err: String(e && e.message || e) }); }); };";

  if (!document.getElementById("where")) return;   // the decoder above is also used by the tests on other pages
  var W = world();
  $("wh-world").textContent = W;
  if (W === "Zenith") {   // the 7-day file is Windia only: say so instead of listing Windia spots to a Zenith player
    $("wh-hr").hidden = true; $("wh-hrsbox").hidden = true; $("wh-hrh").hidden = true; $("wh-hrnote").hidden = true;
  } else fetch(LIVE + "data/covhours.json", { cache: "no-cache" }).then(function (r) { if (!r.ok) throw 0; return r.json(); }).then(hours, function () { hours(null); });

  // ---- last read per spot: the small file for Windia; the board (on request) for Zenith or when the file is missing
  var LAST = null, asked = false, SMALL = W === "Zenith" ? "none" : "waiting";   // the small file: waiting, ok or none
  function useLast(last, how, asof) {
    // the board is live: hold its reads back like the small file's, so no read time is newer than half an hour
    var cut = Math.floor((asof || Date.now() - HOLD) / 600e3) * 600e3;
    Object.keys(last).forEach(function (k) { if (last[k] > cut) last[k] = cut; });
    $("wh-age").textContent = ageLine(cut); $("wh-age").style.visibility = "visible"; $("wh-age").hidden = false;
    LAST = last; drawCold(); if ($("wh-mapbox").open) drawMap(); $("wh-mapsub").textContent = how;
    return (COLDN ? COLDN + " of " + ROOMS * CHANS + " spots in " + W + " not read for a day. " : "Every spot was read in the last day. ") + $("wh-age").textContent;
  }
  // H6: a button that a press removes must not drop the keyboard at the top of the page: the list takes the focus
  // and a polite line says what came of it. Only when the press came from inside the list (not the map's own fold).
  var SAY = el("p", "", ""); SAY.setAttribute("role", "status"); SAY.style.cssText = "position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0 0 0 0);white-space:nowrap";
  $("where").appendChild(SAY);
  var FOCUS = false;
  function speak(t) {
    if (!FOCUS) return; FOCUS = false;
    var cl = $("wh-cold"), b = cl.querySelector("button");
    if (b && /Try again/.test(b.textContent)) b.focus(); else { cl.tabIndex = -1; cl.focus({ preventScroll: false }); }
    SAY.textContent = ""; setTimeout(function () { SAY.textContent = t; }, 60);
  }
  function fromBoard() {
    if (asked) return; asked = true;
    FOCUS = FOCUS || !!(document.activeElement && $("wh-cold").contains(document.activeElement));
    var url = API + "/data/snap" + (W === "Zenith" ? "?w=zenith" : "");
    var cl = $("wh-cold"); cl.textContent = ""; cl.appendChild(el("span", "msg", "Loading " + W + "…"));
    if (FOCUS) { cl.tabIndex = -1; cl.focus(); SAY.textContent = "Loading " + W + "…"; }
    try {
      var wk = new Worker(URL.createObjectURL(new Blob([WSRC], { type: "text/javascript" })));
      wk.onmessage = function (e) { wk.terminate(); if (e.data.err || !e.data.last) fail(); else { var d = e.data, at = d.at || Date.now(); speak(useLast(d.last, W + ", from the price list's board.", Math.min(at - HOLD, d.newest || at - HOLD))); } };
      wk.onerror = function () { wk.terminate(); fail(); };
      wk.postMessage({ url: url });
    } catch (e) { fail(); }
  }
  function offerBoard(msg) {
    var cl = $("wh-cold"); cl.textContent = "";
    if (msg) cl.appendChild(el("span", "msg", msg));
    $("wh-age").hidden = true;   // no age line until there is something it is the age of
    var b = el("button", "btnx ghost", "Show " + W + "'s cold rooms"); b.type = "button"; b.onclick = function () { FOCUS = true; fromBoard(); }; cl.appendChild(b);
    $("wh-mapsub").textContent = "Opens with the cold rooms.";
  }
  function fail() {
    asked = false;
    offerBoard("The coverage couldn't load.");
    $("wh-cold").lastChild.textContent = "Try again";
    $("wh-grid").textContent = "";
    speak("The coverage couldn't load. Try again is next.");
  }
  var COLDN = 0;
  function drawCold() {
    var now = Date.now(), cold = [];
    for (var ch = 1; ch <= CHANS; ch++) for (var rm = 1; rm <= ROOMS; rm++) { var t = LAST[rm + "|" + ch] || 0; if (!t || now - t >= DAY) cold.push([rm, ch, t]); }
    COLDN = cold.length;
    var cl = $("wh-cold"); cl.textContent = "";
    var byRoom = {}; cold.forEach(function (x) { (byRoom[x[0]] || (byRoom[x[0]] = [])).push(x); });
    var chips = [];
    Object.keys(byRoom).forEach(function (rm) { var xs = byRoom[rm]; if (xs.length === CHANS) chips.push({ t: "FM" + rm + " · every channel", hot: true, k: 0, n: CHANS }); else xs.slice(0, 6).forEach(function (x) { chips.push({ t: "FM" + x[0] + " ch " + x[1] + (x[2] ? " · " + ago(x[2]) : " · not seen"), hot: !x[2], k: x[2] || 0, n: 1 }); }); });
    // the list names at most 40 places (a whole room counts as one); the rest are counted, and the map shows every one
    var listed = 0;
    chips.sort(function (a, b) { return a.k - b.k; }).slice(0, 40).forEach(function (c) { cl.appendChild(el("span", c.hot ? "hot" : "", c.t)); listed += c.n; });
    var rest = cold.length - listed;
    if (!cold.length) cl.appendChild(el("span", "msg", "Every spot was read in the last day."));
    var shown = window.matchMedia && window.matchMedia("(min-width: 900px)").matches ? 10 : 6, n = cl.children.length;
    if (rest > 0) cl.appendChild(el("span", "msg", "And " + rest + " more " + (rest === 1 ? "spot" : "spots") + " not read for a day: the coverage map shows every one."));
    if (n > shown + 2) {
      var all = cl.children.length;
      for (var i = shown; i < all; i++) cl.children[i].hidden = true;
      var more = el("button", "btnx ghost", "Show " + (n - shown) + " more"); more.type = "button";
      more.onclick = function () { [].forEach.call(cl.children, function (x) { x.hidden = false; }); more.remove(); FOCUS = true; speak("Showing " + (n - shown) + " more." + (rest > 0 ? " And " + rest + " more spots on the coverage map." : "")); };
      cl.appendChild(more);
    }
  }
  function drawMap() {
    if (!LAST) return;
    var now = Date.now(), g = $("wh-grid"), warm = 0; g.textContent = "";
    var narrow = g.parentNode.clientWidth < 360;
    g.style.gridTemplateColumns = (narrow ? "30px" : "34px") + " repeat(" + ROOMS + ", minmax(0, 1fr))";
    g.appendChild(el("div", "h fm", "FM")); for (var r = 1; r <= ROOMS; r++) g.appendChild(el("div", "h" + (r % 5 === 0 && r < ROOMS ? " g5" : ""), narrow && (r % 5 && r !== 1 || r === ROOMS) ? "" : String(r)));
    for (var ch = 1; ch <= CHANS; ch++) {
      g.appendChild(el("div", "r", narrow ? String(ch) : "ch " + ch));
      for (var rm = 1; rm <= ROOMS; rm++) {
        var t = LAST[rm + "|" + ch] || 0, age = t ? now - t : Infinity, cls = age < H ? "c3" : age < 6 * H ? "c2" : age < DAY ? "c1" : "c0";
        var c = el("div", "c " + cls + (rm % 5 === 0 && rm < ROOMS ? " g5" : "")); c.title = "Free Market " + rm + ", channel " + ch + (t && age < DAY ? ": read " + ago(t) : ": not read in the last day");
        c.setAttribute("data-t", c.title); g.appendChild(c); if (cls !== "c0") warm++;
      }
    }
    g.setAttribute("aria-label", W + ": " + warm + " of " + ROOMS * CHANS + " spots read in the last day");
    $("wh-mapsub").textContent = W + ": " + warm + " of " + ROOMS * CHANS + " spots read in the last day.";
  }
  // a phone has no mouse-over: a tap anywhere on the map picks the nearest square and says when it was read, above
  // the map; on a keyboard the arrows move the pick
  var SEL = -1;
  function pick(i) {
    var cs = $("wh-grid").querySelectorAll(".c"); if (!cs.length) return;
    i = Math.max(0, Math.min(cs.length - 1, i)); var o = $("wh-grid").querySelector(".c.sel"); if (o) o.classList.remove("sel");
    cs[i].classList.add("sel"); SEL = i; $("wh-tip").textContent = cs[i].getAttribute("data-t") + ".";
  }
  $("wh-grid").addEventListener("click", function (e) {
    var cs = this.querySelectorAll(".c"), best = -1, bd = Infinity;
    for (var i = 0; i < cs.length; i++) { var r = cs[i].getBoundingClientRect(), dx = e.clientX - (r.left + r.width / 2), dy = e.clientY - (r.top + r.height / 2), d = dx * dx + dy * dy; if (d < bd) { bd = d; best = i; } }
    if (best >= 0 && bd < 900) pick(best);
  });
  $("wh-grid").addEventListener("keydown", function (e) {
    var step = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -ROOMS, ArrowDown: ROOMS }[e.key]; if (!step) return;
    e.preventDefault(); pick(SEL < 0 ? 0 : SEL + step);
  });
  $("wh-grid").addEventListener("focus", function () { if (SEL < 0) pick(0); });
  var mapBox = $("wh-mapbox");
  mapBox.addEventListener("toggle", function () { if (!mapBox.open) return; if (LAST) drawMap(); else if (SMALL === "none" && !asked) fromBoard(); });
  if (W === "Zenith") offerBoard("");
  else fetch(LIVE + "data/covnow.json", { cache: "no-cache" }).then(function (r) { if (!r.ok) throw 0; return r.json(); }).then(function (j) {
    if (!j || !j.last || j.world !== "Windia") throw 0;
    var last = {}; Object.keys(j.last).forEach(function (k) { last[k] = j.last[k] * 1000; });
    SMALL = "ok"; useLast(last, "", j.asof ? j.asof * 1000 : 0);
    // the map stays closed until asked for, on every screen (K4); links to #where-map open it
  }).catch(function () { SMALL = "none"; if (mapBox.open) fromBoard(); else offerBoard(""); });

  // the cold-room bounty is promised only while the pay settings pay it (data/pay.json, the file the pay job reads)
  fetch("/data/pay.json", { cache: "no-cache" }).then(function (r) { if (!r.ok) throw 0; return r.json(); }).then(function (p) { var b = $("wh-bounty"); if (+p.cold_bonus > 0) b.style.visibility = "visible"; else b.hidden = true; }).catch(function () {});

  // a link to a fold on Earn (#pay, #safety, #update, #wall, #where-map) opens it, so a help search lands on the answer
  // Older addresses with no part of their own go to the nearest one: #earn (the board's link for a signed-in
  // scanner) to "Your earnings" when it shows, else the setup steps; #download to the scanner step; #gatherer (the
  // Discord rank-up post) to "Who's earning this week".
  function openTarget() {
    var id = location.hash.slice(1); if (id === "where-map") id = "wh-mapbox";
    var alias = { earn: $("mine") && !$("mine").hidden ? "mine" : "setup", download: "s2", gatherer: $("rank") && !$("rank").hidden ? "rank" : "setup" };
    var t = id && /^[\w-]+$/.test(id) && document.getElementById(alias[id] || id);
    if (!t) return;
    if (t.tagName === "DETAILS" && !t.open) t.open = true;
    if (alias[id] || t.tagName === "DETAILS") t.scrollIntoView();
  }
  openTarget(); window.addEventListener("hashchange", openTarget);
})();
