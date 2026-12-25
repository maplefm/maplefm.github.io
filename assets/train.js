// The Training page (Dec 2026): pick a class, a job and a level, and get where to train, the weapon and where the points go.
// tools/worldpages.py writes the choices, the levels before 10 and a plain list into the page; each job's levels are a file
// of their own (/training/data/<guide>.json, tools/trainpage.py), loaded when the job is picked. The address keeps the
// choice (?job=cleric&lv=34), so it can be shared and comes back with Back.
(function () {
  var box = document.getElementById("tg"), src = document.getElementById("tgd"), root = document.documentElement;
  if (!box || !src) return;
  var D = JSON.parse(src.textContent), SAY = document.getElementById("tsay"), LAST = 70, W = window.fmWorld === "Zenith" ? 1 : 0;
  var RAW = "https://raw.githubusercontent.com/maplefm/maplefm.github.io/live/data/";
  var CN = { warrior: ["Warrior", 1302007], magician: ["Magician", 1372000], bowman: ["Bowman", 1452002], thief: ["Thief", 1472000] };
  var MANY = { w: "warriors", m: "magicians", b: "bowmen", t: "thieves" }, STAT = ["STR", "DEX", "INT", "LUK"];
  var LESS = { w: "walking time guessed", u: "monster numbers changed by an update", d: "a defense changed without numbers", k: "attack numbers not confirmed", s: "some monsters return slowly" };
  var Q = new URLSearchParams(location.search), JB = "", CL = "", LV = Math.min(LAST, Math.max(0, Math.floor(+Q.get("lv") || 0)));
  var JOBS = D.jobs.filter(function (j) { return !CN[j[0]]; }), VER = {}, FILES = {}, OPEN = false, PRICE = {};
  D.jobs.forEach(function (j) { VER[j[0]] = j[4]; });
  if (JOBS.some(function (j) { return j[0] === Q.get("job"); })) { JB = Q.get("job"); CL = job()[3]; }
  else if (Object.prototype.hasOwnProperty.call(CN, Q.get("cl") || "")) CL = Q.get("cl");

  function job() { return JOBS.filter(function (j) { return j[0] === JB; })[0]; }
  var E = function (s) { return String(s == null ? "" : s).replace(/[&<>"]/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]; }); };
  var N = function (n) { return n.toLocaleString("en-US"); };
  // an estimate never looks exact: three figures and the sign
  var K = function (n) { return n >= 99950 ? Math.round(n / 1e3) + "K" : n >= 1e4 ? Math.round(n / 100) / 10 + "K" : N(Math.round(n / 10) * 10); };
  var mz = function (n) { return '<span class="mz">' + (window.fmPriceMeso ? window.fmPriceMeso(n) : N(n)) + "</span>"; };

  // ---- the files. Which one: the job's own; before 30, without a job, the class's guide for levels 1 to 30
  function which() { return JB || (CL && LV && LV < 30 ? CL : ""); }
  function load(s) {
    var f = FILES[s]; if (f && f !== "failed") return;
    FILES[s] = "loading";
    var go = window.fmTrain && window.fmTrain[s] || fetch("/training/data/" + s + ".json?v=" + VER[s]).then(function (r) { if (!r.ok) throw 0; return r.json(); });
    if (window.fmTrain) delete window.fmTrain[s];
    go.then(function (j) { FILES[s] = j; }, function () { FILES[s] = "failed"; }).then(function () { if (which() === s) draw(OPEN ? "" : "keep"); });
  }

  // ---- today's prices; until they arrive, the ones the page was built with
  function pack(r) {
    var rough = (r.flags || []).some(function (f) { return /^Rough price/.test(f); });
    return r.typ > 0 ? [r.typ, r.salesN || 0, (r.kind !== "sale" ? 1 : 0) | (r.equip ? 2 : 0) | (r.basis === "clean" ? 4 : 0) | (r.check ? 8 : 0) | (r.conf === "lead" || rough ? 16 : 0)] : 0;
  }
  function price(g) {
    var p = g[1] in PRICE ? PRICE[g[1]] : PRICE[" "] ? 0 : g[8][W];
    if (!p || p[2] & 1) return '<span class="t-un">No recent sale</span>';
    if (!(p[2] & 4) || p[2] & 8) return '<span class="t-un">Unclear</span>';
    return (p[1] < 3 || p[2] & 16 ? '<span class="t-un">about </span>' : "") + mz(p[0]);
  }
  if (window.fmPrices) window.fmPrices().then(function (j) {
    PRICE[" "] = 1; (j.rows || []).forEach(function (r) { PRICE[r.item] = pack(r); });
    var e = box.querySelector("[data-fm]"), f = FILES[which()], g = f && f.gear && weapon(f); if (e && g) e.innerHTML = price(g);
  }, function () {});

  // ---- parts
  function word(j) { return j[2] ? ", " + j[2] : ""; }
  function weapon(f) { var g = null; f.gear.forEach(function (x) { if (x[0] <= LV) g = x; }); return g; }
  function route(m) { return '<a class="navh" href="/map.html#route=|' + encodeURIComponent(m[1]) + '">Directions</a>'; }
  function pic(m) { return '<span style="aspect-ratio:' + m[5] + '">' + (m[4] ? '<img src="' + RAW + "minimap/" + m[4] + '.png" alt="" onerror="this.remove()">' : "") + m[6].map(function (k) { return '<i style="left:' + k[0] + "%;top:" + k[1] + '%"></i>'; }).join("") + "</span>"; }
  function mobs(m) {
    return '<span class="t-mb">' + m[7].map(function (b) {
      return "<span>" + (b[0] ? '<img src="' + RAW + "sprite/" + b[0] + '.gif" alt="" onerror="this.remove()">' : "") + "<span><b>" + E(b[1]) + "</b><small>Lv " + b[3] + " · " + N(b[4]) + " HP · " + N(b[5]) + " EXP</small></span></span>";
    }).join("") + "</span>";
  }
  function xp(n) { return '<p class="t-xp"><b>≈' + K(n) + "</b><small>EXP an hour</small></p>"; }
  // a map of a level: [map, EXP, monster, hits a kill, attack, touch, from, also good for, less sure, in the way], before 10: [map, EXP, words]
  function hits(e) { return e.length > 3 ? e[3] + (e[3] === 1 ? " hit" : " hits") + " per " + e[2] : e[2]; }
  function also(e) {
    var o = (e.length > 3 ? e[7] : "").split("").map(function (c) { return MANY[c]; }); if (!e[7]) return "";
    return "also good for " + (o.length === 3 ? "every other class" : o.join(" and "));
  }
  function less(e) { return e.length > 3 ? e[8].split("").filter(Boolean).map(function (c) { return LESS[c]; }) : []; }
  function near(m) { return m[2] ? "Near " + m[2] : m[3]; }
  function big(f, e) {
    var m = f[e[0]], n = [hits(e), e.length > 3 ? "a touch costs about " + N(e[5]) + " HP" : "", also(e)].concat(less(e)).filter(Boolean).join(" · ");
    return '<article class="t-big"><h3><a href="/map/' + m[0] + '/"><span class="t-mm" aria-hidden="true">' + pic(m) + '</span><span class="t-nm">' + E(m[1]) + '</span></a></h3><div class="t-bt"><p>' + E(near(m)) + "</p>" + xp(e[1]) + "</div>" + mobs(m) +
      (e.length > 3 && e[9].length ? '<p class="t-way">' + e[9].map(function (w) { return "Step around " + E(w[0]) + " (" + w[1] + " on the map): you hit " + (w[2] ? "only " + w[2] + "% of the time." : "nothing."); }).join(" ") + "</p>" : "") +
      '<div class="t-ft">' + route(m) + "<small>" + E(n.charAt(0).toUpperCase() + n.slice(1)) + "</small></div></article>";
  }
  function line(f, e) {
    var m = f[e[0]], n = [e.length > 3 ? hits(e) : m[7].slice(0, 2).map(function (b) { return b[1]; }).join(", "), also(e)].concat(less(e), e.length > 3 ? e[9].map(function (w) { return "step around " + w[0]; }) : []).filter(Boolean).join(" · ");
    return '<li class="t-ln"><a href="/map/' + m[0] + '/"><b>' + E(m[1]) + "</b><small>" + E(n) + "</small></a>" + xp(e[1]) + route(m) + "</li>";
  }
  // maps within 10% of the best can't be told apart by an estimate: say so instead of crowning one
  function equal(f, l) {
    var q = l.filter(function (e) { return e[1] >= l[0][1] * 0.9; }).map(function (e) { return f[e[0]][1]; });
    return q.length < 2 ? "" : '<p class="t-eq">' + (q.length === l.length ? (q.length === 2 ? "Both" : "All " + q.length) + " come out about equal" : "<b>" + E(q[0]) + "</b> and <b>" + E(q[1]) + "</b> come out about equal") + ". Take the emptier one.</p>";
  }
  // a map with much lower monsters that would give more by the formulas: what the game pays for those isn't confirmed
  function lower(f) {
    var x = LV > 9 && f.low[LV], m = x && f.maps[x[0]]; if (!x) return "";
    return '<p class="t-lo">Maybe better: <a href="/map/' + m[0] + '/">' + E(m[1]) + "</a> ≈" + K(x[1]) + ". Its monsters are about " + (LV - x[2]) + " levels below you, and we haven’t confirmed that the game gives full EXP for those.</p>";
  }
  // what the estimate takes for granted and what it leaves out, at this level
  function says(f) {
    var x = LV > 9 && f.says[LV]; if (!x) return "";
    return '<p class="t-lo">' + (x[0].length ? "The estimates count " + E(x[0].join(" and ")) + " as always on. " : "") + (x[1] ? "Final Attack isn’t " + (x[0].length ? "in them" : "in the estimates") + ", because we haven’t confirmed how often it strikes. You may earn more." : "") + "</p>";
  }
  function skill(f, n) { return f.sid[n] ? '<img src="/sk/' + f.sid[n] + '.png" alt="">' : ""; }
  // the stars or arrows the estimates count
  function shot(f) { var s = null; f.shot.forEach(function (x) { if (x[0] <= LV) s = x; }); return s ? '<p class="t-nx">The estimates count <b>' + E(s[1]) + "</b>" + (s[2] ? " (attack " + s[2] + ")" : "") + ".</p>" : ""; }
  function gear(f) {
    var g = weapon(f), n = f.gear.filter(function (x) { return x[0] > LV; })[0], WAY = { drop: "Dropped by ", craft: "Craft: ", quest: "Quest: " };
    if (!g) return '<p class="t-no">Any weapon you find, until your job at 10.</p>';
    return '<div class="t-wp"><span class="t-sl"><img src="/i/' + g[2] + '.png" alt=""></span><div><h3>' + (g[3] ? '<a href="/item/' + g[3] + '/">' + E(g[1]) + "</a>" : E(g[1])) + "</h3><p>" + E(g[5].charAt(0).toUpperCase() + g[5].slice(1)) + " " + g[4] + " · needs " +
      g[6].map(function (x) { return (x[0] === "LV" ? "level" : x[0]) + " " + x[1]; }).join(", ") + '</p></div></div><dl class="t-dl">' +
      (g[7] ? "<div><dt>" + E(g[7][0]) + "<small>" + E(g[7][1]) + "</small></dt><dd>" + mz(g[7][2]) + "</dd></div>" : "") +
      "<div><dt>Free Market<small>" + ["Windia", "Zenith"][W] + ", unscrolled</small></dt><dd data-fm>" + price(g) + "</dd></div>" +
      g[9].map(function (w) { return "<div><dt>" + (WAY[w[0]] || "") + E(w[1]) + "<small>" + E(w[2]) + "</small></dt></div>"; }).join("") + "</dl>" + shot(f) +
      (n ? '<p class="t-nx">Next: <b>' + E(n[1]) + "</b> at level " + n[0] + "</p>" : f.gearNote ? '<p class="t-nx">Nothing better is in the game yet. Keep it to 70.</p>' : "");
  }
  function points(f) {
    var s = f.stats[LV - 1], p = f.sp[LV], have = f.have[LV] || {};
    var h = '<div class="t-st">' + s[0].map(function (v, i) { return '<span class="' + (s[1].indexOf(STAT[i]) > 0 && LV > 1 ? "up" : "") + '"><small>' + STAT[i] + "</small><b>" + v + "</b></span>"; }).join("") + '</div><p class="t-nx">At level ' + LV + ": <b>" + E(s[1]) + "</b></p>";
    if (!p) return h + '<p class="t-no">No skill points before level 10.</p>';
    return h + (p[2] ? '<p class="t-nx">' + E(p[2]) + "</p>" : "") + '<ul class="t-sk">' + p[0].map(function (x) { return "<li>" + skill(f, x[0]) + "<span><b>" + E(x[0]) + "</b><small>now " + (have[x[0]] || 0) + " of " + f.max[x[0]] + "</small></span><em>+" + x[1] + "</em></li>"; }).join("") + "</ul>";
  }

  // ---- the road to the last level, closed until asked for
  function road(f) {
    var rows = f.road.map(function (r) {
      var on = LV >= r[0] && LV <= r[1], m = f.maps[r[2]], sk = {};
      var first = null; f.gear.forEach(function (g) { if (g[0] <= r[0]) first = g; });
      var w = (r[0] === f.road[0][0] || r[0] === 30 || (first && first[0] === r[0]) ? [first] : []).concat(f.gear.filter(function (g) { return g[0] > r[0] && g[0] <= r[1]; })).filter(Boolean);
      for (var l = r[0]; l <= r[1]; l++) ((f.sp[l] || [[]])[0]).forEach(function (x) { sk[x[0]] = (sk[x[0]] || 0) + x[1]; });
      return "<tr" + (on ? ' class="on" aria-current="step"' : "") + '><th scope="row">' + r[0] + (r[1] > r[0] ? " to " + r[1] : "") + (on ? " <em>You</em>" : "") + (r[0] === 10 ? "<small>1st job</small>" : r[0] === 30 ? "<small>2nd job</small>" : "") + "</th>" +
        '<td data-h="Train at"><a href="/map/' + m[0] + '/">' + E(m[1]) + "</a><small>≈" + (K(r[3]) === K(r[4]) ? K(r[3]) : K(r[3]) + " to " + K(r[4])) + " EXP an hour</small></td>" +
        '<td data-h="Weapon">' + (w.length ? w.map(function (g) { return (g[0] > r[0] ? "<small>at " + g[0] + "</small> " : "") + E(g[1]); }).join("<br>") : "<small>keep yours</small>") + "</td>" +
        '<td data-h="Skill points">' + Object.keys(sk).map(function (n) { return "<span>" + E(n) + " <b>+" + sk[n] + "</b></span>"; }).join(", ") + "</td></tr>";
    }).join("");
    return '<details class="t-mo"><summary>The road to level ' + f.last + '</summary><div class="t-in"><p>Stay on a map until another is clearly better. EXP an hour is an estimate.</p><table class="t-rd"><thead><tr><th>Level</th><th>Train at</th><th>Weapon</th><th>Skill points</th></tr></thead><tbody>' + rows + "</tbody></table></div></details>";
  }
  function list(t, l) { return '<details class="t-mo"><summary>' + E(t) + "</summary><ul>" + l.map(function (x) { return "<li>" + E(x) + "</li>"; }).join("") + "</ul></details>"; }
  function foot(f, s) {
    return road(f) + (f.bad.length ? list("Common mistakes", f.bad) : "") + D.more.map(function (m) { return list(m[0], m[1]); }).join("") + '<p class="t-own"><a href="/builds/' + s + '/">The full ' + E(f.n) + " guide</a>" +
      f.other.map(function (o) { return ' <a href="/builds/' + o[0] + '/">' + E(o[1]) + " " + E(f.n) + "</a>"; }).join("") + (f.c === "bowman" ? "" : ' <a href="/training/' + f.c + '/">Maps for a ' + (f.c === "magician" ? "high LUK" : "no DEX") + " build</a>") + "</p>";
  }

  // ---- the choices
  function level() {
    var h = '<label class="t-lv' + (LV ? "" : " t-l0") + '"><span>Level</span><select id="tl">' + (LV ? "" : '<option value="0">Level</option>');
    for (var i = 1; i <= LAST; i++) h += "<option" + (i === LV ? " selected" : "") + ">" + i + "</option>";
    return h + "</select></label>";
  }
  function jobs() {
    return '<div class="t-jb" role="group" aria-label="' + (LV && LV < 30 ? "The job you want at level 30" : "Your job") + '">' + JOBS.filter(function (j) { return j[3] === CL; }).map(function (j) {
      return '<button type="button" data-j="' + j[0] + '" aria-pressed="' + (JB === j[0]) + '"><b>' + E(j[1]) + "</b>" + E(word(j).replace(",", "")) + "</button>";
    }).join("") + "</div>";
  }
  function ask() { return '<p class="t-ask">' + (LV && LV < 30 ? "At 30 I’ll be" : "My job") + "</p>" + jobs(); }
  function pick() {
    return '<div class="t-pk"><div class="t-cl" role="group" aria-label="Your class">' + Object.keys(CN).map(function (c) {
      return '<button type="button" data-c="' + c + '" aria-pressed="' + (CL === c) + '"><img src="/i/' + CN[c][1] + '.png" alt="">' + CN[c][0] + "</button>";
    }).join("") + "</div>" + (CL || LV ? level() : "") + (CL ? ask() : "") + "</div>";
  }
  function fold() {      // the choice made, on one line
    var j = job(), a = LV && LV < 30, t = j ? (a ? CN[CL][0] : j[1]) : CN[CL][0], s = j ? (a ? j[1] + word(j) + " at 30" : j[2]) : "";
    return '<div class="t-fd"><img src="/i/' + CN[CL][1] + '.png" alt=""><b>' + E(t) + (s ? "<small>" + E(s) + "</small>" : "") + '</b><span class="t-r">' + level() + '<button type="button" data-ch>Change</button></span></div>';
  }
  function ranges() {
    return '<details class="t-mo t-bl"' + (innerWidth > 760 ? " open" : "") + '><summary>Maps by level</summary><div class="t-rg">' + D.ranges.map(function (r) {
      return '<a href="/training/' + r[2] + '/"><b>Level ' + r[0] + " to " + r[1] + "</b><small>" + E(r[3].join(", ")) + "</small></a>";
    }).join("") + "</div></details>";
  }
  function answer() {
    var s = which(), f = FILES[s];
    if (!s) return CL && LV ? "" : '<p class="t-em">' + (CL ? "Now pick your level" : "Pick your class" + (LV ? "" : ", then your level")) + ". You get the best maps, your weapon and where your points go.</p>" + (CL ? "" : ranges());
    if (!LV) return '<p class="t-em">Now pick your level. You get the best maps, your weapon and where your points go.</p>';
    if (f === "failed") return '<div class="t-wait"><p class="t-em">This didn’t load. Check your connection and try again.</p><p class="t-own"><button type="button" class="t-al" data-again>Try again</button> <a href="/builds/' + s + '/">Open the build guide</a></p></div>';
    if (!f || f === "loading") return '<p class="t-em t-wait" role="status">Loading…</p>';
    var early = LV < 10, M = early ? D.maps : f.maps, l = early ? D.beg[LV][0] : f.lv[LV], tip = D.tips.filter(function (t) { return LV >= t[0] && LV <= t[1] && t[2]; })[0];
    return '<div class="t-a"><section><h2>Train here <small>Estimates ' + (early ? "for a beginner" : "with the build guide’s stats and unscrolled gear") + "</small></h2>" + equal(M, l) + '<ol class="t-ls"><li>' + big(M, l[0]) + "</li>" + l.slice(1).map(function (e) { return line(M, e); }).join("") + "</ol>" +
      lower(f) + says(f) +
      '<p class="t-own"><a href="/map.html#train">Use my own stats and gear</a></p>' +
      (early && D.beg[LV][1].length ? '<div class="t-is"><h3>Still on Maple Island?</h3><ul class="t-ls">' + D.beg[LV][1].map(function (e) { return line(M, e); }).join("") + "</ul><p>Once you sail from Southperry you can’t go back.</p></div>" : "") +
      (tip ? '<p class="t-tip">' + E(tip[2]) + "</p>" : "") + "</section><div>" +
      (JB ? "" : '<section class="t-cd"><h2>What will you be at 30?</h2><p class="t-no">Your weapon and points can differ with the job you want.</p>' + jobs() + "</section>") +
      '<section class="t-cd"><h2>Your weapon</h2>' + gear(f) + '</section><section class="t-cd"><h2>Your points</h2>' + points(f) + "</section></div></div>" + foot(f, s);
  }

  // the new answer in one short line for a screen reader; the page itself stays quiet
  function spoken() {
    var j = job(), f = FILES[which()], M, e;
    if (!LV) return CL ? CN[CL][0] + (j ? ", " + j[1] : "") + ". Now your level." : "";
    if (!CL) return "Level " + LV + ". Now your class.";
    if (!which()) return "Level " + LV + ". Now your job.";
    if (f === "failed") return "This didn’t load.";
    if (!f || f === "loading") return "";
    M = LV < 10 ? D.maps : f.maps; e = (LV < 10 ? D.beg[LV][0] : f.lv[LV])[0];
    return "Level " + LV + (j ? ", " + j[1] : "") + ": " + M[e[0]][1] + ", about " + K(e[1]) + " EXP an hour";
  }
  // where: what gets the keyboard afterwards; "keep" leaves it where it is (a file arrived)
  function draw(where) {
    var s = which(), at = document.activeElement, keep = where === "keep" && box.contains(at) ? (at.id ? "#" + at.id : at.dataset.c ? '[data-c="' + at.dataset.c + '"]' : at.dataset.j ? '[data-j="' + at.dataset.j + '"]' : "[data-ch]") : "";
    if (s && LV && FILES[s] === undefined) load(s);
    var seen = [].map.call(box.querySelectorAll("details[open]:not(.t-bl)"), function (d) { return d.querySelector("summary").textContent; });
    box.innerHTML = '<div class="t-hd"><h1>Where to train at your level</h1></div>' + (!OPEN && CL ? fold() + (JB || (LV && LV < 30) ? "" : '<div class="t-pk t-as">' + ask() + "</div>") : pick()) + answer();
    [].forEach.call(box.querySelectorAll("details:not(.t-bl)"), function (d) { if (seen.indexOf(d.querySelector("summary").textContent) >= 0) d.open = true; });
    var go = keep || (where !== "keep" && where);
    if (go) { var e = box.querySelector(go) || box.querySelector("[data-ch]"); if (e) e.focus({ preventScroll: true }); }
    if (where) { var t = spoken(); if (t) SAY.textContent = t; }
    var u = new URLSearchParams(location.search); u.delete("job"); u.delete("cl"); u.delete("lv");
    if (JB) u.set("job", JB); else if (CL) u.set("cl", CL); if (LV) u.set("lv", LV);
    u = u.toString(); history.replaceState(history.state, "", location.pathname + (u ? "?" + u : "") + location.hash);
  }
  box.addEventListener("click", function (e) {
    var b = e.target.closest("button"); if (!b) return;
    var d = b.dataset, f = "";
    if ("again" in d) { f = "[data-ch]"; FILES[which()] = undefined; }
    else if ("ch" in d) { OPEN = true; f = ".t-cl [aria-pressed=true]"; }
    else if (d.c) { OPEN = false; CL = d.c; if (!job() || job()[3] !== CL) JB = ""; f = '[data-c="' + d.c + '"]'; }
    else if (d.j) { JB = d.j; OPEN = false; f = '[data-j="' + d.j + '"]'; }
    else return;
    if ((d.c || d.j) && !LV) f = "#tl";
    draw(f);
  });
  box.addEventListener("change", function (e) { if (e.target.id === "tl") { LV = +e.target.value; draw("#tl"); } });
  draw(""); root.classList.remove("tg-wait");
})();
