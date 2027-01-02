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
  function say(t, cls) { var s = $("status"); put(s, t); s.className = "status" + (cls ? " " + cls : ""); }
  // text and hidden are written only when they change, so a screen reader doesn't repeat a line at every look
  function put(el, t) { if (el.textContent !== t) el.textContent = t; }
  function hide(el, h) { if (el.hidden !== !!h) el.hidden = !!h; }
  // nothing is sent while no world is picked or the game names another one: the green line says so
  function reading() { return F.state.hold || !F.picked() ? "Reading, but not sending yet." : "Reading. Open shops in the Free Market as usual."; }
  // green only while what is read goes up; plain while nothing is sent, so it never looks fine above the red bar
  function readCls() { return F.state.hold || !F.picked() ? "" : "ok"; }
  // Ready and Stopped follow a pick too: "Nothing was sent yet" stayed on the page after the pick had sent it
  function ready() { return F.picked() ? "Ready. Press Start and pick the MapleStory window." : "Ready. Pick your world below, then press Start."; }
  function stopped() { return F.state.hold === "pick" || !F.picked() ? "Stopped. Nothing was sent yet: pick your world below." : F.state.hold ? "Stopped. Nothing was sent: the world didn't match." : "Stopped. Sending what you read…"; }
  var API = window.FM_API || "https://api.maplefm.gg";
  var LIVE = "https://raw.githubusercontent.com/maplefm/maplefm.github.io/live/";

  // a step's tick and the line under it
  function step(id, state, note) {
    var li = $(id); if (!li) return;
    var c = state === true ? "done" : state === "bad" ? "bad" : ""; if (li.className !== c) li.className = c;
    if (note != null && li.querySelector("em")) put(li.querySelector("em"), note);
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

  // ---------------------------------------------------------------- what each item sells for (the world's own board)
  // Each world's prices come from its own sales only (Zenith's from summary-zenith-public.json, Dec 26 2026).
  var PRICE = {}, PRICE_T = {};
  function prices(world) {
    var z = world === "Zenith", k = z ? "Zenith" : "Windia";
    if (PRICE[k] && Date.now() - PRICE_T[k] < 10 * 60e3) return Promise.resolve(PRICE[k]);
    return fetch(LIVE + "data/" + (z ? "summary-zenith-public.json" : "summary-public.json"), { cache: "no-cache" }).then(function (r) { return r.ok ? r.json() : null; }).then(function (sm) {
      if (!sm || !sm.rows || (z && sm.world && sm.world !== "Zenith")) return PRICE[k] || null;
      var m = {}; sm.rows.forEach(function (r) { if (r && r.item && r.typ > 0 && r.kind === "sale") m[r.item.toLowerCase()] = r; });
      PRICE[k] = m; PRICE_T[k] = Date.now(); return m;
    }).catch(function () { return PRICE[k] || null; });
  }
  function short(n) { n = +n || 0; if (n > 0 && n < 10 && Math.round(n) !== n) return String(Math.round(n * 100) / 100); n = Math.round(n); var t = function (s) { return s.indexOf(".") < 0 ? s : s.replace(/0+$/, "").replace(/\.$/, ""); }; return n >= 999.5e6 ? t((Math.round(n / 1e7) / 100).toFixed(2)) + "B" : n >= 999.5e3 ? t((n >= 9.995e6 ? Math.round(n / 1e5) / 10 : Math.round(n / 1e4) / 100).toFixed(n >= 9.995e6 ? 1 : 2)) + "M" : n >= 1e4 ? t((n >= 99.95e3 ? Math.round(n / 1e3) : Math.round(n / 100) / 10).toFixed(n >= 99.95e3 ? 0 : 1)) + "K" : n.toLocaleString("en-US"); }
  // C("3.5M") marks a meso amount: rich() draws it as the number plus the in-game coin (.mz in nav.css)
  function C(t) { return "\uE000" + t + "\uE001"; }
  function rich(e, t) { String(t).split(/(\uE000[^\uE001]*\uE001)/).forEach(function (p) { if (p.charCodeAt(0) !== 0xE000) { if (p) e.appendChild(document.createTextNode(p)); return; } var z = document.createElement("span"); z.className = "mz"; z.textContent = p.slice(1, -1); e.appendChild(z); }); return e; }
  function cell(tr, t, cls) { var td = document.createElement("td"); rich(td, t); if (cls) td.className = cls; tr.appendChild(td); return td; }
  var DEALT = {};
  // quiet: drawn again after a pick, with no deal sound or log line (the shop was already open)
  function showShop(last, quiet) {
    if (!last || !last.rows || !last.rows.length) return;
    $("shopcard").hidden = false; $("shopname").textContent = last.seller || "a shop";
    // no world picked yet: no world's prices are compared (they could be the wrong world's)
    var world = F.world(), none = F.state.hold === "pick" || !F.picked();
    (none ? Promise.resolve(null) : prices(world)).then(function (P) {
      var tb = $("shoprows").tBodies[0]; tb.textContent = "";
      var priced = 0;
      last.rows.forEach(function (r) {
        var tr = document.createElement("tr"); if (r.so) tr.className = "sold";
        var each = r.p && r.q ? r.p / r.q : 0;
        cell(tr, (r.i || "?") + (r.q > 1 ? " ×" + r.q : ""));
        cell(tr, r.p ? C(short(r.p)) + (r.q > 1 ? " (" + C(short(each)) + " each)" : "") : "", "n");
        var row = P && r.k && r.i ? P[r.i.toLowerCase()] : null;
        cell(tr, row ? C(short(row.typ)) : "", "n");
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
            if (!DEALT[dk] && quiet) DEALT[dk] = 1;
            if (!DEALT[dk]) { DEALT[dk] = 1; try { F.beep("want"); } catch (e) {} mas("jump", "scan"); addLog("Deal in " + (last.seller || "this shop") + ": " + r.i + " at " + short(each) + ", sells for " + short(row.typ) + "."); }
          }
        }
        else if (each >= row.typ * 1.1) cell(tr, Math.round((each / row.typ - 1) * 100) + "% over", "over");
        else cell(tr, "about right", "fair");
        tb.appendChild(tr);
      });
      $("shopnote").textContent = none ? "Pick your world to see what these sell for. Equips still say when they need a hover."
        : !P ? "Prices didn't load, so nothing is compared. Equips still say when they need a hover."
        : priced ? "Sells for is Club FM's price from real " + world + " sales. Equips show the clean copy's price; hover each one until it says stats read." : "None of these have a price from " + world + " sales yet.";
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
    $("sumnote").textContent = F.state.hold === "pick" || !F.picked() ? "Nothing was sent yet: no world is picked. Pick Windia or Zenith above and what you read goes up. If you close this page first, it isn't sent."
      : F.state.hold ? "Nothing was sent: the world didn't match. Pick the right world and scan again."
      : (need ? need + (need === 1 ? " equip" : " equips") + " you passed still " + (need === 1 ? "needs" : "need") + " a hover. " : "") + "Listings show on the site in about 10 minutes. Credits are added up through the day.";
  }
  // signed in: this week so far, from the same place the Earn page reads
  function payLine() {
    fetch(API + "/earn/status", { credentials: "include" }).then(function (r) { return r.ok ? r.json() : null; }).then(function (st) {
      var el = $("payline"); if (!st || !st.signedIn) { el.hidden = true; return; }
      el.hidden = false; el.textContent = "";
      if (st.week) rich(el, "This week so far: " + num(st.week.credits) + " credits. ");
      else el.appendChild(document.createTextNode("No credits yet this week. They start with your first shop. "));
      if (!st.ready) { var a = document.createElement("a"); a.href = "/contribute.html"; a.textContent = "Finish set-up"; el.appendChild(a); }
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
  // the red bar: shown from the moment the page opens, before Start too, while no world is picked
  function holdBar() {
    var gw = F.state.gw, pick = !F.picked() || F.state.hold === "pick", h = pick ? "pick" : F.state.hold;
    hide($("hold"), !h);
    // before the first Start nothing is wrong yet, so the bar asks calmly; it is red once shops are read and not sent
    var calm = pick && !T0; if ($("hold").classList.contains("calm") !== calm) $("hold").classList.toggle("calm", calm);
    hide($("worldlab"), pick);
    var now = $("status").textContent;
    if (F.running() && /^Reading/.test(now)) say(reading(), readCls());
    else if (!F.running() && /^Ready/.test(now)) say(ready(), "ok");
    else if (!F.running() && /^Stopped/.test(now)) { say(stopped()); if (!$("sumcard").hidden) summary(); }
    if (pick) {
      put($("holdtxt"), "Which world are you in?");
      hide($("holdpick"), false); hide($("holdgo"), true); hide($("holdsub"), false);
      put($("holdsub"), "Nothing is sent until your world is known. If you close this page first, your scans are lost.");
      step("st-world", calm ? false : "bad", "Not picked yet. Pick it above, or open Change Channel " + (F.state.chan ? "again." : "once."));
      return;
    }
    hide($("holdpick"), true); hide($("holdsub"), true); hide($("holdgo"), false);
    if (h) {
      put($("holdtxt"), "The game says " + gw + " but this page is set to " + F.world() + ". Nothing is being sent.");
      put($("holdgo"), "Switch to " + gw + " and keep going");
    }
    if (gw) step("st-world", h ? "bad" : true, h ? "The game says " + gw + ". Switch above." : gw + ", read from the game.");
    // picked by hand and not read off the game yet: the pick is shown at once, not "Not picked yet"
    else step("st-world", false, F.world() + ", from your pick above. Open Change Channel " + (F.state.chan ? "again" : "once") + " to check it against the game.");
  }
  $("holdgo").addEventListener("click", function () { var gw = F.state.gw; F.useGameWorld(); $("world").value = gw; $("hold").hidden = true; if (!F.state.hold) holdBar(); step("st-world", true, gw + ", read from the game."); addLog("Switched to " + gw + ". What you read this session goes to " + gw + "'s prices."); });
  function showNeed(c) {
    if (!c || !c.today) return;
    var read = c.today.stats || 0, need = c.need || 0;
    $("need").textContent = need ? need + (need === 1 ? " equip still needs" : " equips still need") + " a hover" : read ? "Every equip you passed has its stats" : "Nothing waiting";
    $("need").className = need ? "warn" : "";
    if (read || need) step("st-stats", read > 0, num(read) + " read today" + (need ? ", " + need + " still " + (need === 1 ? "needs" : "need") + " a hover" : ""));
  }
  F.on(function (k, d) {
    if (k === "signed") {
      $("who").innerHTML = d ? "Signed in as <b></b>. Your scans count toward your credits." : 'Scanning as a guest. <a class="lk" href="' + API + '/login?back=scan">Sign in with Discord</a> so they count for you.';
      if (d) $("who").querySelector("b").textContent = d.ign || d.name || "you";
    }
    if (k === "status" && d === "loading") say("Loading the reader, about 25 MB the first time…");
    if (k === "status" && d === "not-shared") say("Nothing shared. Press Start and pick the MapleStory window.", "");
    if (k === "ready") { step("ck-reader", true, "Loaded."); say(F.running() ? reading() : ready(), F.running() ? readCls() : "ok"); }
    if (k === "error") { step("ck-reader", "bad"); say(d === "unsupported" ? "This browser can't share a window. Use Chrome, Edge or Firefox on a computer." : "The reader didn't start: " + d + ". Try Chrome or Edge.", "no"); }
    if (k === "started") { mas("scan"); BASE = null; NOW = null; T0 = Date.now(); sellers = {}; $("sumcard").hidden = true; F.counts();  $("start").hidden = true; $("stop").hidden = false; holdBar(); step("st-win", true, "Shared."); say(d.ready ? reading() : "Loading the reader, then reading starts…", d.ready ? readCls() : "ok"); }
    if (k === "stopped") { mas("idle"); F.counts(); $("start").hidden = false; $("stop").hidden = true; step("st-win", false, "Press Start and pick the MapleStory window, not the whole screen."); say(stopped()); holdBar(); }
    if (k === "world") { worldBox(); holdBar(); showShop(F.state.last, true); addLog("The game says " + d + ". This page is set to " + d + " from now on."); }
    if (k === "counts") { show(d); showNeed(d); if (d && d.today) { if (!BASE && T0) BASE = d; NOW = d; if (!F.running() && T0) summary(); } }
    if (k === "signed" && d) payLine();
    if (k === "sent") step("st-sent", true, "Last sent at " + hhmm(d) + ". On the site in about 10 minutes.");
    if (k === "tested") shotResult(d);
    if (k === "result") {
      var o = d.out, chan = F.state.chan;
      step("st-ch", !!chan, chan ? "Channel " + chan + "." : "Open Change Channel once (Esc, then Change Channel).");
      holdBar();
      if (o.fw) step("st-win", true, "Shared, " + o.fw + " × " + o.fh + (o.found ? "." : ". Open a shop so the game can be found in it."));
      if (o.shop) { shops++; step("st-shop", true, shops + (shops === 1 ? " shop" : " shops") + " read since you started."); }
      if (o.rows) {
        showShop(o.rows); if (o.rows.seller) sellers[o.rows.seller.toLowerCase()] = 1;
        // the first shop this browser ever sent: say so, once
        var seen = null; try { seen = localStorage.getItem("fm-scan-first"); } catch (e) {}
        if (!seen && !F.state.hold && o.rows.rows.some(function (r) { return r.k; })) {   // never while held: nothing went up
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
  // A browser that never picked shows "Pick your world" and sends nothing until a world is picked or read off the game.
  function worldBox() { var p = F.picked(); $("world-none").hidden = p; $("world").value = p ? F.world() : ""; }
  worldBox(); holdBar();
  function pickWorld(x) {
    if (!x) return;
    // picking the game's world by hand after a mismatch is the same as the Switch button: this session's rows follow
    if (F.state.hold === "world" && x === F.state.gw) { $("world").value = x; $("holdgo").click(); return; }
    var first = F.state.hold === "pick" || !F.picked();
    F.setWorld(x); worldBox(); holdBar(); if (first) showShop(F.state.last, true);
    addLog(first ? "Scanning " + x + ". What you read so far goes to " + x + "'s prices too." : "Scanning " + x + " now. Listings from here on go to " + x + "'s prices.");
  }
  $("world").addEventListener("change", function () { pickWorld($("world").value); });
  ["Windia", "Zenith"].forEach(function (x) { $("pick-" + x).addEventListener("click", function () { pickWorld(x); setTimeout(function () { $("world").focus({ preventScroll: true }); }, 80); }); });   // the pressed button is gone: the keyboard goes to the World box, which shows the pick; a moment later, or a screen reader stays silent
  $("sound").checked = F.sound();
  $("sound").addEventListener("change", function () { F.sound($("sound").checked); });
  $("start").addEventListener("click", function () { F.start(); });
  $("stop").addEventListener("click", function () { F.stop(); });
  if (F.supported()) F.boot();
})();
