// Club FM browser scanner page: the watcher's own window (its log lines, deal alerts, tips, counts) on top of
// scan/engine.js, which shares the game window and runs FM Watcher in a worker. Dec 2 2026: a tick for each step
// (shared, channel, world, shop, stats, sent), a check and a screenshot try-out before starting, what each item in
// the shop just read sells for, and an honest "this needs a computer" on phones.
(function () {
  // the last shop's card can sit in the small pop-out window: look for its parts there too
  var $ = function (id) { return document.getElementById(id) || (pip && pip.document ? pip.document.getElementById(id) : null); };
  var F = window.FMScan;
  function num(n) { return Math.round(n).toLocaleString("en-US"); }
  // the crown mascot in the page header follows what the scanner is doing
  var masT = 0, masZ = 0;
  function mas(m, backTo, ms) {
    var e = $("mas"); if (!e) return; clearTimeout(masT); clearTimeout(masZ); e.setAttribute("data-m", m);
    if (backTo) masT = setTimeout(function () { mas(backTo); }, ms || 2600);
    else if (m === "idle") masZ = setTimeout(function () { if (!F.running()) mas("sleep"); }, 120000);
  }
  setTimeout(function () { var e = $("mas"); if (e && e.getAttribute("data-m") === "wave") mas("idle"); }, 3600);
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
  function short(n) { n = +n || 0; if (n > 0 && n < 10 && Math.round(n) !== n) return String(Math.round(n * 100) / 100); n = Math.round(n); var t = function (s) { return s.indexOf(".") < 0 ? s : s.replace(/0+$/, "").replace(/\.$/, ""); }; return n >= 999.5e6 ? t((Math.round(n * Math.pow(10, (2)) / 1e9) / Math.pow(10, (2))).toFixed(2)) + "B" : n >= 999.5e3 ? t((Math.round(n * Math.pow(10, (n >= 9.995e6 ? 1 : 2)) / 1e6) / Math.pow(10, (n >= 9.995e6 ? 1 : 2))).toFixed(n >= 9.995e6 ? 1 : 2)) + "M" : n >= 1e4 ? t((Math.round(n * Math.pow(10, (n >= 99.95e3 ? 0 : 1)) / 1e3) / Math.pow(10, (n >= 99.95e3 ? 0 : 1))).toFixed(n >= 99.95e3 ? 0 : 1)) + "K" : n.toLocaleString("en-US"); }
  function cell(tr, t, cls) { var td = document.createElement("td"); td.textContent = t; if (cls) td.className = cls; tr.appendChild(td); return td; }
  var DEALT = {};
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
        cell(tr, row ? short(row.typ) : "", "n");
        if (row) priced++;
        // an equip's price depends on its stats, which the list doesn't show: the clean price is given, never a
        // verdict. What the scanner needs to know is whether its stats are read yet.
        if (r.so) cell(tr, "sold", "fair");
        else if (!r.k) cell(tr, "not matched", "fair");
        else if (r.e) cell(tr, r.x ? "stats read" : "needs hover", r.x ? "got" : "need");
        else if (!row) cell(tr, "", "fair");
        // under 15% of what it sells for is far more often a misread bundle than a bargain (the board's own rule)
        else if (each < row.typ * 0.15) cell(tr, "far under, check it", "fair");
        else if (each <= row.typ * 0.9) {
          cell(tr, Math.round((1 - each / row.typ) * 100) + "% under", "under");
          // 25% or more under is the board's Good buy line: called out, with one sound per listing
          if (each <= row.typ * 0.75) {
            tr.className = "deal";
            var dk = (last.seller || "") + "|" + r.i + "|" + r.p + "|" + r.q;
            if (!DEALT[dk]) { DEALT[dk] = 1; try { F.beep("want"); } catch (e) {} mas("jump", "scan"); addLog("Deal in " + (last.seller || "this shop") + ": " + r.i + " at " + short(each) + ", sells for " + short(row.typ) + "."); }
          }
        }
        else if (each >= row.typ * 1.1) cell(tr, Math.round((each / row.typ - 1) * 100) + "% over", "over");
        else cell(tr, "about right", "fair");
        tb.appendChild(tr);
      });
      $("shopnote").textContent = zen ? "Zenith's own prices are still filling in, so nothing is compared here yet. Equips still say when they need a hover."
        : priced ? "Sells for is Club FM's price from real sales. Equips show the clean copy's price; hover each one until it says stats read." : "None of these have a price from sales yet.";
    });
  }

  // ---------------------------------------------------------------- this session: what Stop sums up
  var BASE = null, NOW = null, T0 = 0, sellers = {};
  function summary() {
    if (!BASE || !NOW) return;
    var d = function (k) { return Math.max(0, (NOW.today[k] || 0) - (BASE.today[k] || 0)); };
    var mins = Math.max(1, Math.round((Date.now() - T0) / 60e3)), need = NOW.need || 0;
    $("sumcard").hidden = false;
    $("sumtxt").textContent = num(Object.keys(sellers).length) + (Object.keys(sellers).length === 1 ? " shop" : " shops") + " opened, " + num(d("listings")) + " new listings, " + num(d("sales")) + " sales caught and " + num(d("stats")) + " equip stats read, in " + mins + (mins === 1 ? " minute." : " minutes.");
    $("sumnote").textContent = F.state.hold ? "Nothing was sent: the world didn't match. Pick the right world and scan again."
      : (need ? need + (need === 1 ? " equip" : " equips") + " you passed still " + (need === 1 ? "needs" : "need") + " a hover. " : "") + "Listings show on the site in about 10 minutes. Credits are added up through the day.";
  }
  // signed in: this week so far, from the same place the Earn page reads
  function payLine() {
    fetch(API + "/earn/status", { credentials: "include" }).then(function (r) { return r.ok ? r.json() : null; }).then(function (st) {
      var el = $("payline"); if (!st || !st.signedIn) { el.hidden = true; return; }
      el.hidden = false; el.textContent = "";
      if (st.week) el.appendChild(document.createTextNode("This week so far: " + num(st.week.credits) + " credits, about " + num(st.week.mesos) + " mesos. Paid Friday. "));
      else el.appendChild(document.createTextNode("No credits yet this week. They start with your first shop. "));
      if (!st.ready) { var a = document.createElement("a"); a.href = "/contribute.html"; a.textContent = "Finish set-up to get paid"; el.appendChild(a); }
    }).catch(function () {});
  }
  // the last shop in a small window that stays on top of the game (Chrome and Edge)
  var pip = null;
  if (window.documentPictureInPicture) {
    $("popout").hidden = false;
    $("popout").addEventListener("click", function () {
      if (pip) { pip.close(); return; }
      window.documentPictureInPicture.requestWindow({ width: 420, height: 520 }).then(function (w) {
        pip = w;
        [].forEach.call(document.querySelectorAll("style, link[rel=stylesheet]"), function (n) { w.document.head.appendChild(n.cloneNode(true)); });
        w.document.documentElement.setAttribute("data-theme", document.documentElement.getAttribute("data-theme") || "");
        w.document.body.style.cssText = "margin:0;padding:10px;background:var(--bg1)";
        var card = $("shopcard"), slot = document.createElement("div"); slot.id = "pipslot"; slot.className = "card"; slot.textContent = "The last shop is in the small window beside your game. Close that window to bring it back here.";
        card.parentNode.insertBefore(slot, card); card.style.margin = "0"; w.document.body.appendChild(card);
        $("popout").textContent = "Bring it back";
        w.addEventListener("pagehide", function () { card.style.margin = ""; slot.parentNode.insertBefore(card, slot); slot.remove(); pip = null; $("popout").textContent = "Pop out beside the game"; });
      }).catch(function () {});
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
      $("who").innerHTML = d ? "Signed in as <b></b>. Your scans count toward your Earn total." : 'Scanning as a guest. <a class="lk" href="' + API + '/login?back=scan">Sign in with Discord</a> to earn from them.';
      if (d) $("who").querySelector("b").textContent = d.ign || d.name || "you";
    }
    if (k === "status" && d === "loading") say("Loading the reader, about 25 MB the first time…");
    if (k === "status" && d === "not-shared") say("Nothing shared. Press Start and pick the MapleStory window.", "");
    if (k === "ready") { step("ck-reader", true, "Loaded."); say(F.running() ? "Reading. Open shops in the Free Market as usual." : "Ready. Press Start and pick the MapleStory window.", "ok"); }
    if (k === "error") { step("ck-reader", "bad"); say(d === "unsupported" ? "This browser can't share a window. Use Chrome, Edge or Firefox on a computer." : "The reader didn't start: " + d + ". Try Chrome or Edge.", "no"); }
    if (k === "started") { mas("scan"); BASE = null; NOW = null; T0 = Date.now(); sellers = {}; $("sumcard").hidden = true; F.counts();  $("start").hidden = true; $("stop").hidden = false; step("st-win", true, "Shared."); say(d.ready ? "Reading. Open shops in the Free Market as usual." : "Loading the reader, then reading starts…", "ok"); }
    if (k === "stopped") { mas("idle"); F.counts(); $("start").hidden = false; $("stop").hidden = true; step("st-win", false, "Press Start and pick the MapleStory window, not the whole screen."); say(F.state.hold ? "Stopped. Nothing was sent: the world didn't match." : "Stopped. Sending what you read…"); }
    if (k === "counts") { show(d); showNeed(d); if (d && d.today) { if (!BASE && T0) BASE = d; NOW = d; if (!F.running() && T0) summary(); } }
    if (k === "signed" && d) payLine();
    if (k === "sent") step("st-sent", true, "Last sent at " + hhmm(d) + ". On the site in about 10 minutes.");
    if (k === "tested") shotResult(d);
    if (k === "result") {
      var o = d.out, chan = F.state.chan;
      step("st-ch", !!chan, chan ? "Channel " + chan + "." : "Open Change Channel once (Esc, then Change Channel).");
      if (!F.state.gw && chan) step("st-world", false, F.world() + ", from your pick above. Open Change Channel again to check it against the game.");
      holdBar();
      if (o.fw) step("st-win", true, "Shared, " + o.fw + " × " + o.fh + (o.found ? "." : ". Open a shop so the game can be found in it."));
      if (o.shop) { shops++; step("st-shop", true, shops + (shops === 1 ? " shop" : " shops") + " read since you started."); }
      if (o.rows) {
        showShop(o.rows); if (o.rows.seller) sellers[o.rows.seller.toLowerCase()] = 1;
        // the first shop this browser ever sent: say so, once
        var seen = null; try { seen = localStorage.getItem("fm-scan-first"); } catch (e) {}
        if (!seen && !F.state.hold && o.rows.rows.some(function (r) { return r.k; })) {
          try { localStorage.setItem("fm-scan-first", String(Date.now())); } catch (e) {}
          var n = o.rows.rows.filter(function (r) { return r.k; }).length;
          $("firstcard").hidden = false;
          $("firsttxt").textContent = (o.rows.seller ? o.rows.seller + "'s shop" : "That shop") + ", " + n + (n === 1 ? " listing" : " listings") + ". It goes up within a minute and shows on the site in about 10. Every shop after this one counts the same way.";
        }
      }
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
