// Club FM browser scanner page: the watcher's own window (its log lines, deal alerts, tips, counts) on top of
// scan/engine.js, which shares the game window and runs FM Watcher in a worker. Dec 2 2026: a tick for each step
// (shared, channel, world, shop, stats, sent), a check and a screenshot try-out before starting, what each item in
// the shop just read sells for, and an honest "this needs a computer" on phones.
(function () {
  var $ = function (id) { return document.getElementById(id); };
  var F = window.FMScan;
  function num(n) { return Math.round(n).toLocaleString("en-US"); }
  function say(t, cls) { var s = $("status"); s.textContent = t; s.className = "status" + (cls ? " " + cls : ""); }
  var API = window.FM_API || "https://api.maplefm.gg";
  var LIVE = "https://raw.githubusercontent.com/maplefm/maplefm.github.io/live/";

  // a step's tick and the line under it
  function step(id, state, note) {
    var li = $(id); if (!li) return;
    li.className = state === true ? "done" : state === "bad" ? "bad" : "";
    if (note != null) li.querySelector("em") ? li.querySelector("em").textContent = note : 0;
  }
  function hhmm(t) { return new Date(t).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" }); }

  // ---------------------------------------------------------------- a phone or tablet: say so, offer the link
  var phone = /Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent) || (navigator.maxTouchPoints > 1 && /Macintosh/.test(navigator.userAgent));
  if (phone || !F.supported()) {
    if (phone) {
      $("phonecard").hidden = false; $("startcard").hidden = true; $("checkcard").hidden = true; $("readcard").hidden = true;
      $("copylink").addEventListener("click", function () {
        var u = "https://maplefm.gg/scan/";
        (navigator.clipboard && navigator.clipboard.writeText ? navigator.clipboard.writeText(u) : Promise.reject()).then(function () { $("copied").textContent = "Copied. Open it on your computer."; }, function () { $("copied").textContent = u; });
      });
      return;
    }
    say("This browser can't share a window. Use Chrome, Edge or Firefox on a computer.", "no"); $("start").disabled = true;
    step("ck-share", "bad");
  } else step("ck-share", true);
  step("ck-bg", F.chromium() ? true : "bad");
  $("ck-bgnote").textContent = F.chromium() ? "Chrome and Edge keep reading with this tab behind the game." : "In this browser keep this tab where you can see it, in its own window. Chrome and Edge read from behind the game.";

  // ---------------------------------------------------------------- what each item sells for (Windia's board)
  var PRICE = null, PRICE_T = 0;
  function prices() {
    if (PRICE && Date.now() - PRICE_T < 10 * 60e3) return Promise.resolve(PRICE);
    return fetch(LIVE + "data/summary-public.json", { cache: "no-cache" }).then(function (r) { return r.ok ? r.json() : null; }).then(function (sm) {
      if (!sm || !sm.rows) return PRICE;
      var m = {}; sm.rows.forEach(function (r) { if (r && r.item && r.typ > 0 && r.kind === "sale") m[r.item.toLowerCase()] = r; });
      PRICE = m; PRICE_T = Date.now(); return m;
    }).catch(function () { return PRICE; });
  }
  function short(v) { return v >= 1e6 ? (v / 1e6).toFixed(v >= 1e7 ? 1 : 2).replace(/\.?0+$/, "") + "M" : v >= 1e4 ? (v / 1e3).toFixed(v >= 1e5 ? 0 : 1).replace(/\.0$/, "") + "K" : num(v); }
  function cell(tr, t, cls) { var td = document.createElement("td"); td.textContent = t; if (cls) td.className = cls; tr.appendChild(td); return td; }
  function showShop(last) {
    if (!last || !last.rows || !last.rows.length) return;
    $("shopcard").hidden = false; $("shopname").textContent = last.seller || "a shop";
    var zen = F.world() !== "Windia";
    prices().then(function (P) {
      var tb = $("shoprows").tBodies[0]; tb.textContent = "";
      var priced = 0;
      last.rows.forEach(function (r) {
        var tr = document.createElement("tr"); if (r.so) tr.className = "sold";
        var each = r.p && r.q ? r.p / r.q : 0;
        cell(tr, (r.i || "?") + (r.q > 1 ? " ×" + r.q : ""));
        cell(tr, r.p ? short(r.p) + (r.q > 1 ? " (" + short(each) + " each)" : "") : "", "n");
        var row = !zen && P && r.k && r.i ? P[r.i.toLowerCase()] : null;
        if (!row) { cell(tr, "", "n"); cell(tr, r.so ? "sold" : r.k ? "" : "not matched", "fair"); tb.appendChild(tr); return; }
        priced++;
        cell(tr, short(row.typ), "n");
        // an equip's price depends on its stats, which the list doesn't show: the clean price is given, never a verdict
        if (r.e) cell(tr, "clean copy", "fair");
        else if (r.so) cell(tr, "sold", "fair");
        else if (each <= row.typ * 0.9) cell(tr, Math.round((1 - each / row.typ) * 100) + "% under", "under");
        else if (each >= row.typ * 1.1) cell(tr, Math.round((each / row.typ - 1) * 100) + "% over", "over");
        else cell(tr, "about right", "fair");
        tb.appendChild(tr);
      });
      $("shopnote").textContent = zen ? "Zenith's own prices are still filling in, so nothing is compared here yet."
        : priced ? "Sells for is Club FM's price from real sales. Equips show the clean copy's price; hover one to read its stats." : "None of these have a price from sales yet.";
    });
  }

  // ---------------------------------------------------------------- the scanner's events
  var shops = 0;
  function holdBar() {
    var h = F.state.hold, gw = F.state.gw;
    $("hold").hidden = !h;
    if (h) {
      $("holdtxt").textContent = "The game says " + gw + " but this page is set to " + F.world() + ". Nothing is being sent.";
      $("holdgo").textContent = "Switch to " + gw + " and keep going";
    }
    if (gw) step("st-world", h ? "bad" : true, h ? "The game says " + gw + ". Switch above." : gw + ", read from the game.");
  }
  $("holdgo").addEventListener("click", function () { var gw = F.state.gw; F.useGameWorld(); $("world").value = gw; $("hold").hidden = true; step("st-world", true, gw + ", read from the game."); addLog("Switched to " + gw + ". What you read this session goes to " + gw + "'s prices."); });
  function showNeed(c) {
    if (!c || !c.today) return;
    var read = c.today.stats || 0, need = c.need || 0;
    $("need").textContent = need ? need + (need === 1 ? " equip still needs" : " equips still need") + " a hover" : read ? "Every equip you passed has its stats" : "Nothing waiting";
    $("need").className = need ? "warn" : "";
    if (read || need) step("st-stats", read > 0, num(read) + " read today" + (need ? ", " + need + " still " + (need === 1 ? "needs" : "need") + " a hover" : ""));
  }
  F.on(function (k, d) {
    if (k === "signed") {
      $("who").innerHTML = d ? "Signed in as <b></b>. Your scans count toward your Earn total." : 'Scanning as a guest. <a href="' + API + '/login?back=scan">Sign in with Discord</a> to earn from them.';
      if (d) $("who").querySelector("b").textContent = d.ign || d.name || "you";
    }
    if (k === "status" && d === "loading") say("Loading the reader, about 25 MB the first time…");
    if (k === "status" && d === "not-shared") say("Nothing shared. Press Start and pick the MapleStory window.", "");
    if (k === "ready") { step("ck-reader", true, "Loaded."); say(F.running() ? "Reading. Open shops in the Free Market as usual." : "Ready. Press Start and pick the MapleStory window.", "ok"); }
    if (k === "error") { step("ck-reader", "bad"); say(d === "unsupported" ? "This browser can't share a window. Use Chrome, Edge or Firefox on a computer." : "The reader didn't start: " + d + ". Try Chrome or Edge.", "no"); }
    if (k === "started") { $("start").hidden = true; $("stop").hidden = false; step("st-win", true, "Shared."); say(d.ready ? "Reading. Open shops in the Free Market as usual." : "Loading the reader, then reading starts…", "ok"); }
    if (k === "stopped") { $("start").hidden = false; $("stop").hidden = true; step("st-win", false, "Press Start and pick the MapleStory window, not the whole screen."); say(F.state.hold ? "Stopped. Nothing was sent: the world didn't match." : "Stopped. Sending what you read…"); }
    if (k === "counts") { show(d); showNeed(d); }
    if (k === "sent") step("st-sent", true, "Last sent at " + hhmm(d) + ". On the site in about 10 minutes.");
    if (k === "tested") shotResult(d);
    if (k === "result") {
      var o = d.out, chan = F.state.chan;
      step("st-ch", !!chan, chan ? "Channel " + chan + "." : "Open Change Channel once (Esc, then Change Channel).");
      if (!F.state.gw && chan) step("st-world", false, F.world() + ", from your pick above. Open Change Channel again to check it against the game.");
      holdBar();
      if (o.fw) step("st-win", true, "Shared, " + o.fw + " × " + o.fh + (o.found ? "." : ". Open a shop so the game can be found in it."));
      if (o.shop) { shops++; step("st-shop", true, shops + (shops === 1 ? " shop" : " shops") + " read since you started."); }
      if (o.rows) showShop(o.rows);
      (o.log || []).forEach(addLog);
      if (o.error) addLog("error: " + o.error);
      $("perf").textContent = "Average look " + Math.round(d.avg) + " ms";
    }
  });
  // the watcher's window: its own lines, newest at the bottom
  var LOGN = 60;
  function addLog(line) {
    var box = $("log"), p = document.createElement("div");
    p.textContent = line;
    if (/ DEAL |^\S+ DEAL|deal/i.test(line)) p.className = "deal";
    else if (/^\S+ (read |stats )/.test(line)) p.className = "ok";
    var stick = box.scrollTop + box.clientHeight >= box.scrollHeight - 8;
    box.appendChild(p);
    while (box.childNodes.length > LOGN) box.removeChild(box.firstChild);
    if (stick) box.scrollTop = box.scrollHeight;
  }
  function show(c) {
    if (!c || !c.today) return;
    [["hour", c.hour], ["today", c.today]].forEach(function (p) {
      var x = p[1]; $(p[0]).textContent = num(x.listings) + " listings · " + num(x.shops) + (x.shops === 1 ? " shop · " : " shops · ") + num(x.sales) + " sales caught · " + num(x.stats) + " stats read";
    });
  }

  // ---------------------------------------------------------------- try it on a screenshot
  function shotResult(o) {
    var el = $("shotout");
    if (!o || o.error === "not a picture") { el.textContent = "That isn't a picture. Paste a screenshot of the game."; el.className = "status no"; return; }
    if (o.shop) { el.textContent = "Read " + (o.seller ? o.seller + "'s shop" : "a shop") + ": " + o.rows + " rows, " + o.known + " matched to items. You're set."; el.className = "status ok"; return; }
    el.textContent = "No shop found in that " + (o.fw ? o.fw + " × " + o.fh + " " : "") + "picture. Use a picture of the whole game window, at its real size, with a shop open.";
    el.className = "status no";
  }
  function tryShot(file) {
    if (!file) return;
    if (F.running()) { $("shotout").textContent = "Stop scanning first, then try a screenshot."; $("shotout").className = "status no"; return; }
    if (!F.isReady()) { $("shotout").textContent = "The reader is still loading. Try again in a moment."; $("shotout").className = "status"; return; }
    $("shotout").textContent = "Reading it…"; $("shotout").className = "status";
    F.test(file);
  }
  $("shot").addEventListener("change", function () { tryShot($("shot").files[0]); $("shot").value = ""; });
  addEventListener("paste", function (e) {
    var it = e.clipboardData && [].filter.call(e.clipboardData.items || [], function (x) { return x.type.indexOf("image/") === 0; })[0];
    if (it) { e.preventDefault(); tryShot(it.getAsFile()); }
  });

  $("name").value = F.name();
  $("name").addEventListener("change", function () { F.setName($("name").value); });
  // the world you're scanning in: each world's prices are kept apart. Same choice as the board's World button.
  $("world").value = F.world();
  $("world").addEventListener("change", function () {
    // picking the game's world by hand after a mismatch is the same as the Switch button: this session's rows follow
    if (F.state.hold && $("world").value === F.state.gw) { $("holdgo").click(); return; }
    F.setWorld($("world").value); addLog("Scanning " + $("world").value + " now. Listings from here on go to " + $("world").value + "'s prices."); 
  });
  $("sound").checked = F.sound();
  $("sound").addEventListener("change", function () { F.sound($("sound").checked); });
  $("start").addEventListener("click", function () { F.start(); });
  $("stop").addEventListener("click", function () { F.stop(); });
  if (F.supported()) F.boot();
})();
