// Item card popup (owner's call, Dec 4 2026): clicking an item anywhere on the site opens its live card right there,
// over the page, instead of leaving for the price board. Closing it leaves the page exactly as it was: scroll, level,
// open tabs, typed text. The card is the board's own (/?card=1#item=Name, board.js card mode), loaded in a frame with
// just that item's prices (/data/card), so it is always the same card as on the board.
//
// 1. Links it takes over: /item/<slug>/, /c/<slug>, /#item=Name, and anything with data-card="Name". Ctrl, Cmd,
//    Shift or middle click, and target="_blank", still open the page in a new tab; search engines see plain links.
// 2. Back closes it; the address gets ?open=Name while it's open, so the link can be shared and opens the popup.
// 3. Desktop: a framed panel in the middle. Phone: a sheet from the bottom, closed by its handle, a tap outside or Back.
(function () {
  if (window.FM_QC || /[?&]card=1(&|$)/.test(location.search)) return;
  if (location.pathname === "/" || location.pathname === "/index.html") return;   // the board opens its own cards
  window.FM_QC = 1;
  var NAMES = {}, dlg = null, frame = null, cur = null, lastFocus = null, keepY = 0, failT = 0, pre = null, readyU = "", dropT = 0;
  var css = "" +
    ".qc{position:fixed;inset:0;margin:auto;padding:0;border:0;background:transparent;max-width:none;max-height:none;width:min(1180px,calc(100vw - 48px));height:min(880px,calc(100dvh - 48px));overflow:visible;color:inherit}" +
    ".qc::backdrop{background:rgba(20,12,40,.46)}" +
    ".qc .qcbox{position:relative;width:100%;height:100%;border-radius:18px;overflow:hidden;background:var(--panel,#fff);box-shadow:0 24px 70px rgba(20,12,40,.35);display:flex;flex-direction:column}" +
    ".qc iframe{flex:1;width:100%;border:0;display:block;background:var(--panel,#fff);opacity:0;transition:opacity .12s}" +
    ".qc.on iframe{opacity:1}" +
    ".qc .qcwait{position:absolute;inset:0;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:14px;font:600 15px/1.3 Inter,system-ui,sans-serif;color:var(--muted,#6b6280);pointer-events:none}" +
    ".qc.on .qcwait{display:none}" +
    ".qc .qcwait b{font:800 20px/1.2 Outfit,Inter,system-ui,sans-serif;color:var(--ink,#1b1430);max-width:80%;text-align:center}" +
    ".qc .qcspin{width:26px;height:26px;border-radius:50%;border:3px solid color-mix(in srgb,var(--accent,#6d3fd1) 25%,transparent);border-top-color:var(--accent,#6d3fd1);animation:qcspin .8s linear infinite}" +
    "@keyframes qcspin{to{transform:rotate(360deg)}}" +
    ".qc .qcx{position:absolute;top:10px;right:12px;z-index:2;width:34px;height:34px;border-radius:50%;border:0;background:color-mix(in srgb,var(--ink,#1b1430) 8%,transparent);color:var(--ink,#1b1430);font:700 20px/1 Inter,system-ui,sans-serif;cursor:pointer}" +
    ".qc.on .qcx{display:none}" +
    ".qc .qcfail{position:absolute;inset:0;display:none;flex-direction:column;align-items:center;justify-content:center;gap:14px;font:600 15px/1.4 Inter,system-ui,sans-serif;color:var(--ink,#1b1430);text-align:center;padding:24px}" +
    ".qc.fail .qcfail{display:flex}.qc.fail .qcwait,.qc.fail iframe{display:none}.qc.fail .qcx{display:block}" +
    ".qc .qcfail a{display:inline-flex;align-items:center;height:38px;padding:0 18px;border-radius:999px;background:var(--accent,#6d3fd1);color:#fff;font-weight:700;text-decoration:none}" +
    ".qc .qcgrab{display:none}" +
    "@media (max-width:700px){.qc{inset:auto 0 0 0;margin:0;width:100vw;height:92dvh}" +
    ".qc .qcbox{border-radius:18px 18px 0 0}" +
    ".qc .qcgrab{display:flex;justify-content:center;align-items:center;height:22px;flex:none;cursor:grab;touch-action:none;background:var(--panel,#fff)}" +
    ".qc .qcgrab::before{content:'';width:44px;height:5px;border-radius:3px;background:color-mix(in srgb,var(--ink,#1b1430) 22%,transparent)}" +
    ".qc .qcx{top:28px}}" +
    "@media (prefers-reduced-motion:no-preference){.qc[open] .qcbox{animation:qcin .16s ease-out}@media (max-width:700px){.qc[open] .qcbox{animation:qcup .22s cubic-bezier(.2,.8,.3,1)}}}" +
    "@keyframes qcin{from{opacity:0;transform:scale(.985)}}@keyframes qcup{from{transform:translateY(40%)}}" +
    "html.qclock,html.qclock body{overflow:hidden!important}";

  // the world named by the link that was pressed (?w=zenith on a Zenith listing's link): it wins over the page's and the
  // saved one for as long as the card is open
  var asked = "";
  function wof(v) { v = String(v || "").toLowerCase(); return v === "zenith" || v === "windia" ? v : ""; }
  function world() { if (asked) return asked === "zenith" ? "zenith" : ""; try { var pw = document.querySelector('meta[name="fm-world"]'); if (pw) return pw.content === "zenith" ? "zenith" : ""; var m = /[?&]w=([a-z]+)/i.exec(location.search); var w = ((m ? m[1] : localStorage.getItem("fm-world")) || "").toLowerCase(); return w === "zenith" ? "zenith" : ""; } catch (e) { return ""; } }
  function el(t, c, x) { var e = document.createElement(t); if (c) e.className = c; if (x != null) e.textContent = x; return e; }

  function build() {
    if (dlg) return;
    var st = el("style"); st.textContent = css; document.head.appendChild(st);
    dlg = el("dialog", "qc"); dlg.setAttribute("aria-label", "Item prices");
    var box = el("div", "qcbox"), grab = el("div", "qcgrab"), wait = el("div", "qcwait"), fail = el("div", "qcfail"), x = el("button", "qcx", "×");
    grab.setAttribute("aria-hidden", "true");
    wait.appendChild(el("b")); wait.appendChild(el("span", "qcspin"));
    x.type = "button"; x.setAttribute("aria-label", "Close"); x.addEventListener("click", function () { close(); });
    frame = el("iframe"); frame.title = "Item prices";
    box.appendChild(grab); box.appendChild(frame); box.appendChild(wait); box.appendChild(fail); box.appendChild(x); dlg.appendChild(box);
    document.body.appendChild(dlg);
    dlg.addEventListener("cancel", function (e) { e.preventDefault(); close(); });
    dlg.addEventListener("click", function (e) { if (e.target === dlg) close(); });   // the dimmed area around the card
    // phone: drag the handle down to close
    var y0 = null;
    grab.addEventListener("pointerdown", function (e) { y0 = e.clientY; grab.setPointerCapture(e.pointerId); box.style.transition = "none"; });
    grab.addEventListener("pointermove", function (e) { if (y0 == null) return; var d = Math.max(0, e.clientY - y0); box.style.transform = d ? "translateY(" + d + "px)" : ""; });
    var up = function (e) { if (y0 == null) return; var d = e.clientY - y0; y0 = null; box.style.transition = "transform .18s"; box.style.transform = ""; if (d > 90) close(); };
    grab.addEventListener("pointerup", up); grab.addEventListener("pointercancel", up);
  }

  // the card's prices, asked for at the click (or the hover) while the card itself starts up; the card picks them up
  // through FM_QC_GET instead of asking again. Kept 25 seconds.
  var PRE = {};
  function cardUrl(name) { return "https://api.maplefm.gg/data/card?item=" + encodeURIComponent(name) + "&w=" + (world() ? "zenith" : "windia"); }
  function prefetch(name) {
    var u = cardUrl(name), c = PRE[u];
    if (c && Date.now() - c.at < 25e3) return;
    PRE[u] = { at: Date.now(), p: fetch(u).then(function (r) { return r.ok ? r.text() : null; }).catch(function () { return null; }) };
  }
  window.FM_QC_GET = function (u) { var c = PRE[u]; return c && Date.now() - c.at < 25e3 ? c.p : null; };
  // the world this page itself is set to, by its address or its own mark. The card must be told it, Windia too: with none
  // named it opens the saved world, so a Windia link opened Zenith's card for a player who picked Zenith
  function named() { if (asked) return true; try { return !!document.querySelector('meta[name="fm-world"]') || /[?&]w=(windia|zenith)\b/i.test(location.search); } catch (e) { return false; } }
  function src(name, page) {
    var w = world() || (named() ? "windia" : "");
    return "/?card=1" + (w ? "&w=" + w : "") + (page ? "&page=" + page : "") + "#item=" + encodeURIComponent(name);
  }
  // Two of these addresses often differ only after the #, and then the browser keeps the old card and loads nothing: the
  // second item opened from Market Close never came (Dec 22 2026). So the new address has n=1 when the card in
  // the frame hasn't, and the other way round. Each one is a real load, from two cached copies of the page at most.
  var turn = false;
  function turned() { return /[?&]n=1(&|$)/.test(frame.contentWindow.location.search); }
  function go(u) {
    readyU = ""; frame.setAttribute("data-u", u);
    try { turn = !turned(); } catch (e) { turn = !turn; }
    var a = turn ? u.replace("card=1", "card=1&n=1") : u;
    try { frame.contentWindow.location.replace(a); } catch (e) { frame.src = a; }
  }
  // is the card in the frame the one last asked for? The card before it can still say "ready" while it is being replaced
  function current() { try { return turned() === turn; } catch (e) { return true; } }
  function load(name, page) {
    cur = { name: name, page: page, w: world() }; prefetch(name);
    dlg.classList.remove("on", "fail");
    dlg.querySelector(".qcwait b").textContent = name;
    var f = dlg.querySelector(".qcfail"); f.textContent = "";
    f.appendChild(el("span", null, "Live prices for " + name + " didn't load."));
    var a = el("a", null, page ? "Open its page" : "Open on the price board"); a.href = (page ? "/item/" + page + "/" : "/") + "?w=" + (world() || "windia") + (page ? "" : "#item=" + encodeURIComponent(name)); a.setAttribute("data-nocard", ""); f.appendChild(a);
    clearTimeout(failT); failT = setTimeout(function () { if (!dlg.classList.contains("on")) dlg.classList.add("fail"); }, 12000);
    var u = src(name, page);
    clearTimeout(dropT);
    if (pre && pre.name === name && frame.getAttribute("data-u") === u) { if (readyU === u) { clearTimeout(failT); dlg.classList.add("on"); } return; }   // already loading from the hover
    go(u);
  }

  function open(name, page, from, quiet) {
    build();
    if (!dlg.open) {
      lastFocus = from || document.activeElement; keepY = window.scrollY;
      document.documentElement.classList.add("qclock");
      try { dlg.showModal(); } catch (e) { dlg.setAttribute("open", ""); }
      try { dlg.focus(); } catch (e) {}
    }
    if (!cur || cur.name !== name || cur.w !== world()) load(name, page);
    // the address names the open item, and Back closes it
    try {
      var u = new URL(location.href); u.searchParams.set("open", name); u.searchParams.set("openw", world() || "windia"); var st = { fmqc: name, page: page || "", w: asked };
      if (quiet) history.replaceState(st, "", u);
      else if (history.state && history.state.fmqc) history.replaceState(st, "", u);
      else history.pushState(st, "", u);
    } catch (e) {}
  }
  function hide() {
    if (!dlg || !dlg.open) return;
    clearTimeout(failT);
    try { dlg.close(); } catch (e) { dlg.removeAttribute("open"); }
    dlg.classList.remove("on", "fail"); cur = null; pre = null; asked = "";
    unload();
    document.documentElement.classList.remove("qclock");
    if (Math.abs(window.scrollY - keepY) > 1) window.scrollTo(0, keepY);
    var f = lastFocus; lastFocus = null;
    if (f && f.focus) { var back = function () { try { f.focus({ preventScroll: true }); } catch (e) {} }; back(); setTimeout(back, 0); }
  }
  // a closed card stops asking for prices
  function unload() { readyU = ""; pre = null; if (!frame) return; frame.removeAttribute("data-u"); try { frame.contentWindow.location.replace("about:blank"); } catch (e) {} }
  function close() {
    if (!dlg || !dlg.open) return;
    if (history.state && history.state.fmqc) { history.back(); return; }   // popstate hides it
    hide();
    try { var u = new URL(location.href); u.searchParams.delete("open"); u.searchParams.delete("openw"); history.replaceState(history.state, "", u); } catch (e) {}
  }
  window.addEventListener("popstate", function (e) {
    var s = e.state;
    if (s && s.fmqc) { asked = wof(s.w); open(s.fmqc, s.page || "", null, true); } else hide();
  });

  // messages from the card in the frame
  window.addEventListener("message", function (e) {
    if (e.origin !== location.origin || !e.data || !e.data.fmcard || !frame || e.source !== frame.contentWindow) return;
    var m = e.data;
    if ((m.ready || m.failed) && !current()) return;
    if (m.ready) { readyU = frame.getAttribute("data-u") || ""; if (dlg.open) { clearTimeout(failT); dlg.classList.add("on"); } }
    else if (m.failed) dlg.classList.add("fail");
    else if (m.close) close();
    // a card that starts loading while the pointer only rests on a link can turn out to have a fuller name ("One-Handed Sword Attack Scroll"
    // is one of several rates) and asks for that one. Nobody clicked, so nothing opens; a click starts it afresh
    else if (m.open) { if (dlg.open) open(m.open, "", null, true); else unload(); }
    else if (m.openSlug) nameOf(m.openSlug).then(function (n) { if (n) open(n, m.openSlug, null, true); else location.href = "/item/" + m.openSlug + "/"; });
    else if (m.go) { hide(); location.href = m.go; }
  });

  // an item page's slug to the item's name: its share page (/c/<slug>/, about 1 KB) names it
  function nameOf(slug) {
    if (NAMES[slug]) return NAMES[slug];
    NAMES[slug] = fetch("/c/" + slug + "/").then(function (r) { return r.ok ? r.text() : ""; }).then(function (t) {
      var m = /#item=([^"'&]+)"/.exec(t); try { return m ? decodeURIComponent(m[1]) : ""; } catch (e) { return ""; }
    }).catch(function () { return ""; });
    return NAMES[slug];
  }
  function target(a) {
    if (!a || a.hasAttribute("data-nocard") || (dlg && dlg.contains(a))) return null;
    if (a.dataset.card) return { name: a.dataset.card };
    var h = a.getAttribute("href"); if (!h) return null;
    var u; try { u = new URL(h, location.href); } catch (e) { return null; }
    if (u.origin !== location.origin) return null;
    var m = /item=([^&]+)/.exec(u.hash), w = wof(u.searchParams.get("w"));
    if (m && (u.pathname === "/" || u.pathname === "/index.html")) { try { return { name: decodeURIComponent(m[1]), w: w }; } catch (e) { return null; } }
    var s = /^\/(?:item|c)\/([a-z0-9-]+)\/?$/.exec(u.pathname);
    if (s && !u.hash) return { slug: s[1], w: w };
    return null;
  }
  document.addEventListener("click", function (e) {
    if (e.defaultPrevented || e.button || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    var a = e.target && e.target.closest ? e.target.closest("a[href], [data-card]") : null;
    if (!a || a.target === "_blank" || a.hasAttribute("download")) return;
    var t = target(a); if (!t) return;
    e.preventDefault();
    if (t.name) { asked = t.w || ""; open(t.name, "", a); return; }
    // on the item's own page, its live card
    nameOf(t.slug).then(function (n) { if (n) { asked = t.w || ""; open(n, t.slug, a); } else location.href = a.href; });
  });
  // a pointer resting on an item starts the card loading, so it's there by the click
  document.addEventListener("pointerover", function (e) {
    if (e.pointerType !== "mouse" || (dlg && dlg.open)) return;
    var a = e.target && e.target.closest ? e.target.closest("a[href], [data-card]") : null; if (!a) return;
    var t = target(a); if (!t) return;
    var rest = function (n) { if (!n || (dlg && dlg.open)) return; asked = t.w || ""; build(); prefetch(n); var u = src(n, t.slug || ""); if (frame.getAttribute("data-u") === u) return; pre = { name: n }; go(u); clearTimeout(dropT); dropT = setTimeout(function () { if (!dlg.open) unload(); }, 30000); };
    clearTimeout(a._qcT); a._qcT = setTimeout(function () { if (t.name) rest(t.name); else nameOf(t.slug).then(rest); }, 120);
  });
  document.addEventListener("pointerout", function (e) { var a = e.target && e.target.closest ? e.target.closest("a[href], [data-card]") : null; if (a) clearTimeout(a._qcT); });
  // a shared link (?open=Name) opens the popup over the page
  (function () {
    var q = new URLSearchParams(location.search), n = q.get("open"), w = wof(q.get("openw")); if (!n) return;
    var go = function () { try { history.replaceState(null, "", (function () { var u = new URL(location.href); u.searchParams.delete("open"); u.searchParams.delete("openw"); return u; })()); } catch (e) {} asked = w; open(n, ""); };
    if (document.body) go(); else document.addEventListener("DOMContentLoaded", go);
  })();
})();
