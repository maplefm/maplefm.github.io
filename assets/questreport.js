// Quest reward reports: a signed-in player says what a quest gave them. The form starts filled with what the site
// shows now, so "it's right" is one click and a fix is a few keys. worker/src/rewards.js decides what goes live.
// window.FMQuestReport(q, {signed, acct, back}) -> a node to put in the quest's detail view.
(function () {
  var CSS = ".qrep{margin:10px 0 2px}.qrep-open{font:inherit;font-weight:700;font-size:13px;padding:6px 12px;border-radius:999px;border:1px solid var(--line,#e6ddf6);background:transparent;color:var(--accent,#6d3fd1);cursor:pointer;text-decoration:none;display:inline-block}" +
    ".qrep-open:hover{background:var(--gold-soft,#fff3d1)}.qrep-box{margin-top:8px;padding:12px;border:1px solid var(--line,#e6ddf6);border-radius:12px;max-width:440px}" +
    ".qrep-box h4{margin:0 0 8px;font-size:14px}.qrep-row{display:flex;gap:8px;align-items:center;margin:6px 0}.qrep-row label{width:64px;font-weight:700;font-size:13px}" +
    ".qrep-row input{font:inherit;font-size:14px;padding:6px 8px;border:1px solid var(--line,#e6ddf6);border-radius:8px;background:transparent;color:inherit;min-width:0}" +
    ".qrep-row input.n{width:110px}.qrep-row input.c{width:64px}.qrep-row input.i{flex:1}.qrep-x,.qrep-add{font:inherit;font-size:13px;border:0;background:transparent;color:var(--muted,#6c6188);cursor:pointer;padding:4px 6px}" +
    ".qrep-go{display:flex;gap:8px;margin-top:10px;flex-wrap:wrap}.qrep-go button{font:inherit;font-weight:700;font-size:13px;padding:7px 14px;border-radius:999px;border:1px solid var(--accent,#6d3fd1);cursor:pointer}" +
    ".qrep-send{background:var(--accent,#6d3fd1);color:#fff}.qrep-cancel{background:transparent;color:var(--accent,#6d3fd1)}.qrep-msg{margin:8px 0 0;font-size:13px;font-weight:700}.qrep-msg.bad{color:#c0392b}";
  function css() { if (document.getElementById("qrep-css")) return; var s = document.createElement("style"); s.id = "qrep-css"; s.textContent = CSS; document.head.appendChild(s); }
  function el(t, c, x) { var e = document.createElement(t); if (c) e.className = c; if (x != null) e.textContent = x; return e; }
  function tokh() { var t = ""; try { t = localStorage.getItem("fm-tok") || ""; } catch (e) {} return t ? { Authorization: "Bearer " + t } : {}; }
  var WORDS = { exp: "EXP", meso: "mesos", fame: "fame", get: "items" };

  window.FMQuestReport = function (q, o) {
    css(); o = o || {};
    var wrap = el("div", "qrep");
    if (!o.signed) { var a = el("a", "qrep-open", "Sign in to report this quest's rewards"); a.href = (o.acct || "") + "/login?back=" + (o.back || "quests"); wrap.appendChild(a); return wrap; }
    var open = el("button", "qrep-open", "Report what this quest gave you"); open.type = "button"; wrap.appendChild(open);
    var box = null;
    open.addEventListener("click", function () {
      if (box) { box.hidden = !box.hidden; return; }
      box = el("div", "qrep-box"); box.appendChild(el("h4", null, "What did you get?"));
      var num = {};
      [["exp", "EXP"], ["meso", "Mesos"], ["fame", "Fame"]].forEach(function (f) {
        var r = el("div", "qrep-row"), l = el("label", null, f[1]), i = el("input", "n"); i.type = "number"; i.inputMode = "numeric"; i.step = "1"; if (f[0] !== "fame") i.min = "0";
        i.value = String(q[f[0]] || 0); i.id = "qrep-" + f[0] + "-" + q.id; l.htmlFor = i.id; num[f[0]] = i; r.appendChild(l); r.appendChild(i); box.appendChild(r);
      });
      var items = el("div"); box.appendChild(items);
      function row(name, count) {
        var r = el("div", "qrep-row"), l = el("label", null, items.children.length ? "" : "Items"), c = el("input", "c"), i = el("input", "i"), x = el("button", "qrep-x", "Remove");
        c.type = "number"; c.inputMode = "numeric"; c.min = "1"; c.step = "1"; c.value = String(count || 1); c.setAttribute("aria-label", "How many"); i.type = "text"; i.maxLength = 60; i.value = name || ""; i.placeholder = "Item name"; i.setAttribute("aria-label", "Item name"); x.type = "button";
        x.addEventListener("click", function () { r.remove(); });
        r.appendChild(l); r.appendChild(c); r.appendChild(i); r.appendChild(x); items.appendChild(r);
      }
      (q.get || []).forEach(function (g) { row(g[0], g[1]); });
      var add = el("button", "qrep-add", "+ Add an item"); add.type = "button"; add.addEventListener("click", function () { if (items.children.length < 8) row("", 1); }); box.appendChild(add);
      var go = el("div", "qrep-go"), send = el("button", "qrep-send", "Send report"), cancel = el("button", "qrep-cancel", "Cancel"), msg = el("p", "qrep-msg"); send.type = cancel.type = "button"; msg.setAttribute("role", "status");
      go.appendChild(send); go.appendChild(cancel); box.appendChild(go); box.appendChild(msg);
      cancel.addEventListener("click", function () { box.hidden = true; });
      send.addEventListener("click", function () {
        var body = { qid: q.id, n: q.n, get: [] }, bad = "";
        ["exp", "meso", "fame"].forEach(function (k) { var v = Number(num[k].value); if (num[k].value === "" || !isFinite(v) || Math.round(v) !== v || (k !== "fame" && v < 0)) bad = "Check the " + WORDS[k] + " number."; body[k] = v; });
        Array.prototype.forEach.call(items.children, function (r) { var ins = r.querySelectorAll("input"), n = ins[1].value.trim(), c = Number(ins[0].value); if (!n) return; if (!(c >= 1) || Math.round(c) !== c) bad = "Check how many " + n + "."; body.get.push([n, c]); });
        msg.className = "qrep-msg" + (bad ? " bad" : ""); if (bad) { msg.textContent = bad; return; }
        send.disabled = true; msg.textContent = "Sending";
        // no answer in 30 seconds counts as not sent; the same player's report on the same quest is kept once
        var stop = window.AbortController ? new AbortController() : null, t = setTimeout(function () { if (stop) stop.abort(); }, 30000);
        fetch((o.acct || "") + "/quest/report", { method: "POST", credentials: "include", headers: tokh(), body: JSON.stringify(body), signal: stop ? stop.signal : undefined }).then(function (r) { return r.json().then(function (j) { return { s: r.status, j: j }; }); }).then(function (r) {
          clearTimeout(t); send.disabled = false;
          if (r.s === 401) { msg.className = "qrep-msg bad"; msg.textContent = "Sign in again to send this."; return; }
          if (r.s === 429) { msg.className = "qrep-msg bad"; msg.textContent = "That's a lot of reports. Try again in an hour."; return; }
          if (!r.j || !r.j.ok) { msg.className = "qrep-msg bad"; msg.textContent = "That didn't save. Check the numbers and try again."; return; }
          var wait = Object.keys(r.j.status).filter(function (k) { return r.j.status[k] !== "live"; });
          msg.textContent = wait.length ? "Saved. Thank you. It goes live when a second player reports the same." : "Saved. Thank you. It's confirmed and updates on the site within a day.";
        }).catch(function () { clearTimeout(t); send.disabled = false; msg.className = "qrep-msg bad"; msg.textContent = "Couldn't reach Club FM, so that didn't save. Try again."; });
      });
      wrap.appendChild(box);
    });
    return wrap;
  };
})();
