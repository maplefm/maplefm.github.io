// Training prototype UI. Talks only to the model interface (TrainModel.create(...).evaluate(...)); never computes a
// game number itself. Two layouts share every control: concept A (answer first) and concept B (workbench).
(function () {
  "use strict";
  var $ = function (id) { return document.getElementById(id); };
  function el(tag, cls, txt) { var e = document.createElement(tag); if (cls) e.className = cls; if (txt != null) e.textContent = txt; return e; }
  function fmt(n) { return n == null || !isFinite(n) ? null : Math.round(n).toLocaleString("en-US"); }
  function short(n) { if (n == null || !isFinite(n)) return null; var a = Math.abs(n), s = a >= 1e6 ? (a / 1e6).toFixed(a >= 1e7 ? 0 : 1) + "M" : a >= 1e4 ? Math.round(a / 1e3) + "K" : Math.round(a).toLocaleString("en-US"); return (n < 0 ? "−" : "") + s; }
  function val(n, unit) { var s = short(n); if (s === null) { var x = el("span", "na", "not available"); return x; } var b = el("span", null, s + (unit || "")); if (n < 0) b.className = "neg"; return b; }
  function pct(n) { return n == null ? "?" : Math.round(n * 100) + "%"; }
  var LIVE_SPRITE = "https://raw.githubusercontent.com/maplefm/maplefm.github.io/live/data/sprite/";

  var OBJ = {
    fastest: { name: "Fastest leveling", key: function (m) { return m.exp_hr.sustainable; }, line: "Most EXP an hour you can keep up, solo." },
    profit: { name: "Most profit", key: function (m) { return m.mesos_hr.net; }, line: "Most mesos an hour after HP potions. MP, ammo and travel aren't counted yet." },
    balanced: { name: "Balanced", key: function (m) { return m.score.balanced; }, line: "Half EXP, half profit, each measured against the best map at your level." },
    self_sustaining: { name: "Pays for itself", key: function (m) { return m.mesos_hr.net >= 0 ? m.exp_hr.sustainable : -1; }, line: "Fastest EXP among maps whose income covers HP potions." },
    low_capital: { name: "Low starting mesos", key: function (m) { return -(m.mesos_hr.hp_cost || 0); }, line: "Lowest potion spend an hour, so you can start with little." },
    low_consumable: { name: "Fewest potions", key: function (m) { return -(m.pots_hr || 0); }, line: "Fewest HP potions an hour." },
    valuable_drops: { name: "Valuable drops", key: function (m) { return m.jackpot_hr; }, line: "Rare drops (under 1%) worth the most on the market, as an average an hour. Long-run average only: most hours drop none." }
  };
  // thread 04's model words some objectives differently (it counts MP, and capital is what a map costs to start)
  var OBJ_REAL = {
    profit: { line: "Most reliable mesos an hour after HP and MP potions. Shown only where measured meso drops cover at least half the kills.", key: function (m) { return m.mesos_hr.net; } },
    self_sustaining: { line: "Fastest EXP among maps whose reliable income covers potions. Maps with unknown income come after.", key: function (m) { return m.mesos_hr.net == null ? -2 : m.mesos_hr.net >= 0 ? m.exp_hr.sustainable : -1; } },
    low_capital: { line: "Cheapest maps to start (the potions you carry out). Enter your mesos under More to rank what you can afford by EXP.", key: function (m) { return m.start_capital == null ? null : -m.start_capital; } },
    low_consumable: { line: "Lowest potion spend an hour, HP and MP together.", key: function (m) { return m.mesos_hr.total_cost == null ? null : -m.mesos_hr.total_cost; } },
    valuable_drops: { line: "Rare drops (under 1%) at their sellable value, as a long-run average an hour. Most hours drop none.", key: function (m) { return m.jackpot_hr; } }
  };
  function objLine(o) { return R && R.model !== "stand-in" && OBJ_REAL[o] ? OBJ_REAL[o].line : OBJ[o].line; }
  var S = { cls: "Assassin", lv: 30, world: "Windia", preset: "typical", island: "unknown", build: "", exppct: 0, target: 40, mesos: null, obj: "fastest", concept: "a", tab: "train", open: "", cmp: [], showAll: false };
  var DATA = null, MODEL = null, R = null;

  // ---------------------------------------------------------------- state in the address, so a view can be shared and tested
  function readHash() {
    var q = new URLSearchParams(location.hash.slice(1));
    if (q.get("cls")) S.cls = q.get("cls"); if (q.get("lv")) S.lv = Math.max(1, Math.min(200, +q.get("lv") || 1));
    ["world", "preset", "island", "obj", "concept", "tab", "build", "model", "exp", "stars"].forEach(function (k) { if (q.get(k)) S[k] = q.get(k); });
    if (S.world) S.world = /^zenith$/i.test(S.world) ? "Zenith" : "Windia";   // a link may spell the world in lower case
    if (q.get("target")) S.target = +q.get("target"); if (q.get("open")) S.open = q.get("open"); if (q.get("mesos") != null && q.get("mesos") !== "") S.mesos = Math.max(0, +q.get("mesos") || 0);
  }
  function writeHash() {
    var q = new URLSearchParams({ cls: S.cls, lv: S.lv, world: S.world, obj: S.obj, concept: S.concept, tab: S.tab });
    if (S.cls === "Beginner") q.set("island", S.island); if (S.preset !== "typical") q.set("preset", S.preset); if (S.build) q.set("build", S.build); if (S.model) q.set("model", S.model); if (S.exp) q.set("exp", S.exp); if (S.stars) q.set("stars", S.stars); if (S.mesos != null) q.set("mesos", S.mesos);
    if (S.tab === "plan") q.set("target", S.target);
    history.replaceState(null, "", "#" + q.toString());
  }

  // ---------------------------------------------------------------- data
  function loadData() {
    if (window.__PROTO_DATA) return Promise.resolve(window.__PROTO_DATA);
    var j = function (u) { return fetch(u).then(function (r) { if (!r.ok) throw new Error(u + " " + r.status); return r.json(); }); };
    return Promise.all([j("data/world.json"), j("../../assets/classic-skills.json"), j("data/mobs.json"), j("data/prices-windia.json"), j("data/prices-zenith.json"), j("data/trainruns.json"), j("data/SNAPSHOT.json"), j("data/summary-windia.json"), j("data/summary-zenith.json"), j("data/itemdb.json")])
      .then(function (r) { return { world: r[0], skills: r[1], mobs: r[2], prices: { windia: r[3], zenith: r[4] }, runs: r[5], snapshot: r[6], summaries: { windia: r[7], zenith: r[8] }, itemdb: r[9] }; });
  }

  function character() {
    return { class: S.cls, level: S.lv, exp_pct: S.exppct, world: S.world, mesos: S.mesos, preset: S.preset, build: S.build || null, island_status: S.cls === "Beginner" ? S.island : "left" };
  }
  function sorted(maps, obj) {
    // the training model ranks each objective itself; maps it couldn't compare (rank null) follow, fastest first
    if (maps.length && maps[0].rank && obj in maps[0].rank) {
      var rk = maps.filter(function (m) { return m.rank[obj] != null; }).sort(function (a, b) { return a.rank[obj] - b.rank[obj]; });
      var rest = maps.filter(function (m) { return m.rank[obj] == null; }).sort(function (a, b) { return (a.rank.fastest || 1e9) - (b.rank.fastest || 1e9); });
      return rk.concat(rest);
    }
    var k = OBJ[obj].key;
    return maps.slice().sort(function (a, b) { var x = k(a), y = k(b); x = x == null ? -Infinity : x; y = y == null ? -Infinity : y; return y - x || b.exp_hr.sustainable - a.exp_hr.sustainable; });
  }

  // ---------------------------------------------------------------- controls
  function fillJobs() {
    var s = $("cls"); s.textContent = "";
    var fams = {}; Object.keys(window.ClassicDmg.JOBS).forEach(function (j) { var f = window.ClassicDmg.JOBS[j].fam; (fams[f] = fams[f] || []).push(j); });
    Object.keys(fams).forEach(function (f) { if (f === "Beginner") { s.appendChild(new Option("Beginner", "Beginner")); return; } var g = el("optgroup"); g.label = f; fams[f].forEach(function (j) { g.appendChild(new Option(j, j)); }); s.appendChild(g); });
    s.value = S.cls;
  }
  // jobs a character this level can't be yet are greyed out (thread 04's jobGraph: 1st job from 10, 2nd job from 30).
  // Lowering the level below the job's start moves the picker to the job the character would still have.
  function minLevel(j) { var g = MODEL && MODEL.jobGraph ? (JG = JG || MODEL.jobGraph()) : null; if (g && g[j]) return g[j].min_level; var J = window.ClassicDmg.JOBS[j]; return j === "Beginner" ? 1 : J && J.job ? 30 : 10; }
  var JG = null, JOBNOTE = "";
  function fitJob() {
    [].forEach.call($("cls").options, function (o) { var m = minLevel(o.value); o.disabled = S.lv < m; o.text = o.value + (S.lv < m ? " (from level " + m + ")" : ""); });
    JOBNOTE = "";
    // S.aim keeps the job the player asked for, so the plan still advances to it and it comes back once the level allows
    if (S.aim && S.lv >= minLevel(S.aim)) { S.cls = S.aim; S.aim = ""; $("cls").value = S.cls; fillBuilds(); }
    if (S.lv < minLevel(S.cls)) { var from = S.cls, J = window.ClassicDmg.JOBS[S.cls]; S.cls = J && J.job && S.lv >= 10 ? J.fam : "Beginner"; if (S.cls === (J && J.fam)) S.aim = from; JOBNOTE = from + " starts at level " + minLevel(from) + ", so this shows a level " + S.lv + " " + S.cls + (S.aim ? " and the level plan advances to " + from + " at " + minLevel(from) : "") + "."; $("cls").value = S.cls; fillBuilds(); }
    else if (S.aim) JOBNOTE = S.aim + " starts at level " + minLevel(S.aim) + ", so this shows a level " + S.lv + " " + S.cls + " and the level plan advances to " + S.aim + " at " + minLevel(S.aim) + ".";
  }
  function fillBuilds() {
    var s = $("build"), types = window.ClassicDmg.buildTypes(S.cls); s.textContent = "";
    types.forEach(function (t) { var b = window.ClassicDmg.BUILDS[t]; s.appendChild(new Option(b ? b.name : t, t)); });
    if (types.indexOf(S.build) < 0) S.build = types[0] || ""; s.value = S.build; s.disabled = types.length < 2;
  }
  function syncControls() {
    $("lv").value = S.lv; $("cls").value = S.cls; $("mesos").value = S.mesos == null ? "" : S.mesos; $("world").value = S.world; $("preset").value = S.preset; $("target").value = S.target;
    $("island").hidden = S.cls !== "Beginner";
    document.querySelectorAll("[data-island]").forEach(function (b) { b.setAttribute("aria-pressed", String(b.dataset.island === S.island)); });
    document.querySelectorAll("[data-obj]").forEach(function (b) { b.setAttribute("aria-pressed", String(b.dataset.obj === S.obj)); });
    document.querySelectorAll("[data-concept]").forEach(function (b) { b.setAttribute("aria-pressed", String(b.dataset.concept === S.concept)); });
    document.querySelectorAll("[data-tab]").forEach(function (b) { b.setAttribute("aria-pressed", String(b.dataset.tab === S.tab)); });
    $("app").className = "concept-" + S.concept;
    $("v-train").hidden = S.tab !== "train"; $("v-plan").hidden = S.tab !== "plan";
  }
  function wire() {
    $("lv").addEventListener("change", function () { S.lv = Math.max(1, Math.min(MODEL && MODEL.maxLevel || 200, Math.round(+this.value || 1))); if (S.target <= S.lv) S.target = Math.min(200, S.lv + 10); S.open = ""; S.cmp = []; go(); });
    $("cls").addEventListener("change", function () { S.cls = this.value; S.aim = ""; S.open = ""; S.cmp = []; fillBuilds(); go(); });
    $("world").addEventListener("change", function () { S.world = this.value; go(); });
    $("preset").addEventListener("change", function () { S.preset = this.value; go(); });
    $("build").addEventListener("change", function () { S.build = this.value; go(); });
    $("exppct").addEventListener("change", function () { S.exppct = Math.max(0, Math.min(99.9, +this.value || 0)); go(); });
    $("target").addEventListener("change", function () { S.target = Math.max(S.lv + 1, Math.min(200, Math.round(+this.value || S.lv + 1))); go(); });
    $("mesos").addEventListener("change", function () { S.mesos = this.value === "" ? null : Math.max(0, +this.value); go(); });
    $("more").addEventListener("click", function () { var a = $("adv"); a.hidden = !a.hidden; this.setAttribute("aria-expanded", String(!a.hidden)); });
    document.querySelectorAll("[data-island]").forEach(function (b) { b.addEventListener("click", function () { S.island = b.dataset.island; S.open = ""; S.cmp = []; go(); }); });
    document.querySelectorAll("[data-obj]").forEach(function (b) { b.addEventListener("click", function () { S.obj = b.dataset.obj; S.open = ""; S.partial = false; go(); }); });
    document.querySelectorAll("[data-concept]").forEach(function (b) { b.addEventListener("click", function () { S.concept = b.dataset.concept; go(); }); });
    document.querySelectorAll("[data-tab]").forEach(function (b) { b.addEventListener("click", function () { S.tab = b.dataset.tab; go(); }); });
  }

  // ---------------------------------------------------------------- shared pieces
  function sprite(m) {
    var b = el("span", "sp"), init = (m.name || "?").slice(0, 1);
    var inl = window.__PROTO_SPRITES; if (m.mob_id != null && (inl ? inl[m.mob_id] : !window.__PROTO_OFFLINE)) { var im = new Image(); im.alt = ""; im.loading = "lazy"; im.src = inl ? inl[m.mob_id] : LIVE_SPRITE + m.mob_id + ".gif"; im.onerror = function () { im.remove(); b.textContent = init; }; b.appendChild(im); } else b.textContent = init;
    return b;
  }
  function mobChips(x) {
    var w = el("div", "mobsrow");
    (typeof mergedMobs === "function" && MODEL && MODEL.world ? mergedMobs(x) : x.mobs).forEach(function (m) {
      var c = el("span", "mob"); c.appendChild(sprite(m));
      var t = el("span"); t.appendChild(el("b", null, m.name + " ×" + m.count));
      t.appendChild(el("small", null, ("Lv " + m.lv + " · " + (m.hits ? m.hits + (m.hits === 1 ? " hit" : " hits") : m.hits === null && m.ok !== false ? "" : "can't kill") + (m.hit_chance != null && m.hit_chance < 0.995 ? " · " + pct(m.hit_chance) + " land" : "") + (m.counted ? "" : " · in the way, not counted")).replace(/ · $/, "").replace(/ ·  · /, " · ")));
      c.appendChild(t); w.appendChild(c);
    });
    return w;
  }
  function confChip(x) { var c = el("span", "chip " + (x.confidence === "high" ? "high" : x.confidence === "medium" ? "med" : "low"), (x.confidence || "unknown") + " confidence"); c.title = x.observed ? "A real run on this map at a nearby level exists" : "Model estimate with no in-game measurement for this map and level"; return c; }
  function accessChip(x) { if (!x.eligibility || x.eligibility.status === "accessible") return null; var c = el("span", "chip req", x.eligibility.status === "unknown" ? "Way in not confirmed" : "Has requirements"); c.title = x.eligibility.reasons.map(function (r) { return r.text; }).join("; "); return c; }
  function whyRank(list, x, obj) {
    // one plain sentence: what the top map gives up against the strongest alternative on the other axis
    var other = obj === "fastest" ? sorted(list, "profit")[0] : sorted(list, "fastest")[0];
    if (!other || other === x) return null;
    var de = (other.exp_hr.sustainable - x.exp_hr.sustainable) / Math.max(1, x.exp_hr.sustainable), dm = other.mesos_hr.net != null && x.mesos_hr.net != null ? other.mesos_hr.net - x.mesos_hr.net : null;
    var parts = [];
    if (Math.abs(de) >= 0.01) parts.push(Math.round(Math.abs(de) * 100) + "% " + (de > 0 ? "more" : "less") + " EXP");
    if (dm != null && Math.abs(dm) >= 500) parts.push(short(Math.abs(dm)) + " " + (dm > 0 ? "more" : "fewer") + " mesos an hour");
    if (!parts.length) return null;
    return "What would change it: " + (other.label || other.name) + " gives " + parts.join(" and ") + ".";
  }
  function spawnPlot(x, big) {
    var m = MODEL.world.maps[x.name]; if (!m || !m.mobpos || !m.mobpos.length || !m.w || !m.h || !m.mm) return null;
    // mobpos holds spawn points in the map's own coordinates; mm = [centerX, centerY, mag, w, h] from the game files
    var cx = m.mm[0], cy = m.mm[1], ns = "http://www.w3.org/2000/svg", svg = document.createElementNS(ns, "svg");
    svg.setAttribute("viewBox", "0 0 " + m.w + " " + m.h); svg.setAttribute("role", "img"); if (big) svg.dataset.thumb = "1"; svg.setAttribute("aria-label", m.mobpos.length + " spawn points on " + x.name + ", drawn to scale from the game files");
    var ids = {}; x.mobs.forEach(function (mb, i) { ids[mb.mob_id] = i; });
    var cols = ["#6d3fd1", "#e0a91c", "#1d7a5a", "#c2410c", "#2563eb"];
    m.mobpos.forEach(function (p) { var c = document.createElementNS(ns, "circle"); c.setAttribute("cx", p[1] + cx); c.setAttribute("cy", p[2] + cy); c.setAttribute("r", Math.max(m.w, m.h) / (svg.dataset.thumb ? 45 : 90)); c.setAttribute("fill", cols[(ids[p[0]] || 0) % cols.length]); c.setAttribute("opacity", ".8"); svg.appendChild(c); });
    var w = el("div", "spawn"); w.appendChild(svg); w.appendChild(el("p", "note", "Where monsters appear on this map, to scale. Colours match the monster list."));
    return w;
  }
  function potName(x, n) { var nm = x.pot_name || (R.potion.hp && R.potion.hp.name) || ""; return nm ? nm + (n === 1 ? "" : "s") : ""; }
  function mathTable(x) {
    if (R.model !== "stand-in") return mathTableReal(x);
    var w = el("div", "math"), t = el("table"), add = function (k, v, src) { var r = el("tr"); r.appendChild(el("td", null, k)); var c = el("td", "n"); if (v instanceof Node) c.appendChild(v); else c.textContent = v; r.appendChild(c); r.appendChild(el("td", "note", src || "")); t.appendChild(r); };
    var k = x.kill || {};
    add("Main attack", k.attack || "?", "classic-dmg.js typical build");
    add("Hits to kill " + (k.main_mob || ""), k.hits_to_kill != null ? String(k.hits_to_kill) : "?", "damage engine, game files");
    add("Hit chance", pct(k.hit_chance), "engine accuracy model (estimate)");
    add("Seconds a kill, average", k.sec_per_kill != null ? k.sec_per_kill.toFixed(2) : "?", "engine");
    add("Walking between kills, s", x.walk_s != null ? x.walk_s.toFixed(2) : "?", x.walk_from_simulator ? "map simulator (trainsim)" : "rough estimate");
    add("Kills an hour", fmt(x.kills_hr), x.respawn_limited ? "capped by respawn" : "kill speed + walking");
    add("EXP an hour, theoretical", val(x.exp_hr.theoretical), "no walking, no respawn limit");
    add("EXP an hour, sustainable", val(x.exp_hr.sustainable), "what the ranking uses");
    add("EXP an hour, conservative", val(x.exp_hr.conservative), "not computed today");
    add("EXP an hour, observed", val(x.exp_hr.observed), x.observed ? "real run " + x.observed.logged + ", level " + x.observed.level : "no real run here");
    add("Mesos dropped an hour (gross, liquid)", val(x.mesos_hr.gross), "wiki meso range, or 2.1×level+3 at 70%");
    add("Common drops at market value", val(x.mesos_hr.market_dependent), "drops 1% or more, not equipment, " + S.world + " typical price");
    add("HP potions an hour", x.pots_hr != null ? x.pots_hr.toFixed(0) + " " + potName(x) : "?", "damage taken: hand-tuned per-class factor (estimate)");
    add("HP potion cost an hour", val(x.mesos_hr.hp_cost ? -x.mesos_hr.hp_cost : x.mesos_hr.hp_cost), R.potion.hp ? R.potion.hp.from : "");
    add("MP cost an hour", val(x.mesos_hr.mp_cost), "not counted today");
    add("Ammo, travel, other", val(x.mesos_hr.other_cost), "not counted today");
    add("Net mesos an hour", val(x.mesos_hr.net), "gross + common drops − HP potions");
    w.appendChild(t);
    var src = el("p", "note", "Sources: " + x.provenance.join(" · ") + ". Formulas: today's site (" + R.calc_version + ").");
    w.appendChild(src);
    return w;
  }
  // thread 04's model: every line is one of its fields; a missing one says why (its own "unavailable" notes)
  function mathTableReal(x) {
    var w = el("div", "math"), t = el("table"), why = {}; (x.unavailable || []).forEach(function (u) { why[u.field] = u.reason; });
    var add = function (k, v, src, head) { var r = el("tr", head ? "sub" : null); r.appendChild(el(head ? "th" : "td", null, k)); var c = el("td", "n"); if (v instanceof Node) c.appendChild(v); else if (v != null) c.textContent = v; r.appendChild(c); r.appendChild(el("td", "note", src || "")); t.appendChild(r); };
    var cost = function (v) { return val(v == null ? v : -v); }, k = x.kill || {}, mh = x.mesos_hr;
    add("Killing", null, "", true);
    add("Main attack", k.attack || "?", "typical build for the job and level");
    add("Hits to kill " + (k.main_mob || ""), k.hits_to_kill != null ? String(k.hits_to_kill) : "?", "combat engine (provisional formulas)");
    add("Hit chance", pct(k.hit_chance), "combat engine accuracy (provisional)");
    add("Seconds a kill, with walking", k.sec_per_kill != null ? k.sec_per_kill.toFixed(2) : "?", "engine and walk model");
    add("Kills an hour", fmt(x.kills_hr), x.respawn_limited ? "capped by respawn" : x.supply_share != null ? "uses " + pct(x.supply_share) + " of what respawns" : "");
    add("EXP an hour", null, "", true);
    add("Theoretical", val(x.exp_hr.theoretical), "no walking, no respawn limit");
    add("Sustainable", val(x.exp_hr.sustainable), "what the ranking uses");
    add("Conservative", val(x.exp_hr.conservative), "you get " + Math.round(R.assumptions.conservative_supply * 100) + "% of the respawns");
    add("If respawn is half as fast", val(x.exp_hr.if_respawn_half_speed), "sensitivity check");
    add("Observed", val(x.exp_hr.observed), x.observed ? "a real run near this level" : "no real run here");
    add("Mesos an hour, " + S.world, null, "", true);
    add("Meso drops", val(mh.meso_drops), "wiki meso ranges");
    add("Drops sold to an NPC", val(mh.npc_sales), "game-file NPC prices");
    add("Drops sold on the market (firm prices)", val(mh.market_firm), "quarter-low of recent sales, capped by what sells a day");
    add("Reliable income", val(mh.liquid), "the three lines above");
    add("Rare drops, long-run average", val(mh.rare_expected), mh.rare_share != null ? pct(mh.rare_share) + " of expected income; not in net" : "not in net");
    add("HP potions", cost(mh.hp_cost), x.pots_hr != null ? Math.round(x.pots_hr) + " " + potName(x, Math.round(x.pots_hr)) + " an hour" : "");
    add("MP potions", cost(mh.mp_cost), x.mp_pots_hr != null ? Math.round(x.mp_pots_hr) + " " + (x.mp_pot_name || "") + (Math.round(x.mp_pots_hr) === 1 ? "" : "s") + " an hour" + (why["mesos_hr.mp_cost"] ? "; " + why["mesos_hr.mp_cost"] : "") : why["mesos_hr.mp_cost"] || "");
    add("Ammo, travel, other", cost(mh.other_cost), why["mesos_hr.other_cost"] || (mh.other_cost == null ? "not counted yet" : ""));
    add("Net, reliable", val(mh.net), mh.net == null ? "not stated: measured meso drops cover " + pct(mh.income_coverage) + " of kills" + (mh.net_counted_part != null ? " (the counted part alone is " + short(mh.net_counted_part) + ")" : "") : "reliable income − potions");
    add("Net, with market and rare drops", val(mh.net_expected), "what an average hour could bring");
    add("Mesos to start", val(x.start_capital), "the potions you carry out");
    w.appendChild(t);
    if (x.confidence_notes.length) w.appendChild(el("p", "note", "Confidence " + x.confidence + ": " + x.confidence_notes.join("; ") + "."));
    w.appendChild(el("p", "note", "Sources: " + x.provenance.join(" · ") + ". Model version " + R.calc_version + "."));
    return w;
  }
  function dropsTable(x) {
    var real = R.model !== "stand-in";
    // thread 04's model lists only the rare drops (under 1%) item by item; common drops are in the money lines
    if (!x.drops.length) return el("p", "note", real ? "No rare drops (under 1 in 100) here. Common drops are counted in \"How this is worked out\" (NPC and market lines); the model doesn't list them item by item yet." : "No drop list for these monsters in the wiki copy.");
    var t = el("table"), h = el("tr");
    (real ? ["Item", "Chance", "NPC pays", "Market", "Counted at"] : ["Item", "From", "Chance", "Market", "Sales 24h", "Counted"]).forEach(function (s) { h.appendChild(el("th", null, s)); }); t.appendChild(h);
    var seen = {};
    x.drops.filter(function (d) { var k = d.item + "|" + d.p; if (seen[k]) return false; seen[k] = 1; return true; }).sort(function (a, b) { return (b.p || 0) * (b.value_market || b.value_liquid || 0) - (a.p || 0) * (a.value_market || a.value_liquid || 0); }).slice(0, 14).forEach(function (d) {
      var r = el("tr"); r.appendChild(el("td", null, d.item + (d.rare ? " ★" : ""))); if (!real) r.appendChild(el("td", null, d.mob));
      r.appendChild(el("td", "n", d.p == null ? "unknown" : (d.p * 100).toFixed(d.p < 0.01 ? 2 : 1) + "%"));
      if (real) { var nv = el("td", "n"); nv.appendChild(d.value_npc ? el("span", "meso", short(d.value_npc)) : el("span", "na", "–")); r.appendChild(nv); }
      var mv = el("td", "n"); mv.appendChild(d.value_market == null ? el("span", "na", "no price") : el("span", "meso", short(d.value_market))); r.appendChild(mv);
      if (real) r.appendChild(el("td", null, d.rare ? "rare: average only" : !d.value_liquid ? "nothing" + (d.note ? " (" + d.note + ")" : "") : d.via === "market" ? "market, " + short(d.value_liquid) : "NPC, " + short(d.value_liquid)));
      else { r.appendChild(el("td", "n", d.sales_24h == null ? "–" : String(d.sales_24h))); r.appendChild(el("td", null, d.counted ? "yes" : d.rare ? "rare: shown, not counted" : d.equip ? "equipment: not counted" : d.value_market == null ? "no price" : "no")); }
      t.appendChild(r);
    });
    var w = el("div", "math"); w.appendChild(t); w.appendChild(el("p", "note", "★ under 1 in 100. Drop chances: MapleStory Classic Wiki copy (game data built " + R.data_as_of.world + (R.data_as_of.wiki_down_since ? "; the wiki has been unreachable since " + R.data_as_of.wiki_down_since : "") + "). Market: " + S.world + " public summary, " + (R.data_as_of.prices || "?").slice(0, 16).replace("T", " ") + " UTC." + (real ? " An item counts once: at the NPC price, or at the market's low sale price when that is firm and higher." : "")));
    return w;
  }
  function detail(x) {
    var d = el("div", "detail");
    var top = el("div", "row-flex"); top.appendChild(el("b", null, x.name)); top.appendChild(document.createTextNode(" · " + x.region + (x.near_town ? " · near " + x.near_town : "") + " "));
    top.appendChild(confChip(x)); var ac = accessChip(x); if (ac) top.appendChild(ac); if (x.pareto) { var p = el("span", "chip p", "Best trade-off"); p.title = "No other map here gives both more EXP and more mesos"; top.appendChild(p); }
    d.appendChild(top);
    if (x.why) d.appendChild(el("p", "why", x.why));
    d.appendChild(mobChips(x));
    if (x.eligibility && x.eligibility.reasons.length) d.appendChild(el("p", "note", "Access: " + x.eligibility.reasons.map(function (r) { return r.text; }).join("; ") + "."));
    var s1 = el("details", "sec"); s1.appendChild(el("summary", null, "How this is worked out")); var i1 = el("div", "in"); i1.appendChild(mathTable(x)); s1.appendChild(i1); d.appendChild(s1);
    var s2 = el("details", "sec"); s2.appendChild(el("summary", null, R.model !== "stand-in" ? "Rare drops and what they're worth" : "Drops and what they're worth")); var i2 = el("div", "in"); i2.appendChild(dropsTable(x)); s2.appendChild(i2); d.appendChild(s2);
    var sp = spawnPlot(x); if (sp) { var s3 = el("details", "sec"); s3.appendChild(el("summary", null, "Where the monsters spawn")); var i3 = el("div", "in"); i3.appendChild(sp); s3.appendChild(i3); d.appendChild(s3); }
    return d;
  }
  function tradeoffChart(list, onPick) {
    var ns = "http://www.w3.org/2000/svg", W = 640, H = 320, P = 46, svg = document.createElementNS(ns, "svg");
    svg.setAttribute("viewBox", "0 0 " + W + " " + H); svg.setAttribute("role", "img");
    var pts = list.filter(function (x) { return x.mesos_hr.net != null; });
    svg.setAttribute("aria-label", "EXP an hour against net mesos an hour for " + pts.length + " maps. The best trade-offs are filled.");
    if (!pts.length) return el("p", "note", "No mesos figures for this world.");
    var mxE = Math.max.apply(null, pts.map(function (x) { return x.exp_hr.sustainable; })) || 1, mnN = Math.min(0, Math.min.apply(null, pts.map(function (x) { return x.mesos_hr.net; }))), mxN = Math.max.apply(null, pts.map(function (x) { return x.mesos_hr.net; })) || 1;
    var X = function (v) { return P + (v - mnN) / (mxN - mnN || 1) * (W - P - 14); }, Y = function (v) { return H - P + 10 - v / mxE * (H - P - 10); };
    var line = function (x1, y1, x2, y2) { var l = document.createElementNS(ns, "line"); l.setAttribute("x1", x1); l.setAttribute("y1", y1); l.setAttribute("x2", x2); l.setAttribute("y2", y2); l.setAttribute("stroke", "currentColor"); l.setAttribute("opacity", ".2"); svg.appendChild(l); };
    var txt = function (x, y, s, anchor) { var t = document.createElementNS(ns, "text"); t.setAttribute("x", x); t.setAttribute("y", y); if (anchor) t.setAttribute("text-anchor", anchor); t.textContent = s; svg.appendChild(t); };
    line(P, H - P + 10, W - 10, H - P + 10); line(P, 8, P, H - P + 10); if (mnN < 0) line(X(0), 8, X(0), H - P + 10);
    txt(W / 2, H - 8, "Net mesos an hour →", "middle"); txt(P - 4, 16, "EXP/h", "end"); txt(P - 4, H - P + 10, "0", "end"); txt(P - 4, 24, short(mxE), "end"); txt(W - 12, H - P + 24, short(mxN), "end"); if (mnN < 0) txt(P, H - P + 24, short(mnN));
    var front = pts.filter(function (x) { return x.pareto; }).sort(function (a, b) { return a.mesos_hr.net - b.mesos_hr.net; });
    if (front.length > 1) { var pl = document.createElementNS(ns, "polyline"); pl.setAttribute("points", front.map(function (x) { return X(x.mesos_hr.net) + "," + Y(x.exp_hr.sustainable); }).join(" ")); pl.setAttribute("fill", "none"); pl.setAttribute("stroke", "#1d7a5a"); pl.setAttribute("stroke-width", "2"); pl.setAttribute("stroke-dasharray", "4 3"); svg.appendChild(pl); }
    pts.forEach(function (x) {
      var g = document.createElementNS(ns, "g"); g.setAttribute("class", "pt"); g.setAttribute("tabindex", "0"); g.setAttribute("role", "button"); g.setAttribute("aria-label", x.name + ": " + short(x.exp_hr.sustainable) + " EXP and " + short(x.mesos_hr.net) + " mesos an hour");
      var c = document.createElementNS(ns, "circle"); c.setAttribute("cx", X(x.mesos_hr.net)); c.setAttribute("cy", Y(x.exp_hr.sustainable)); c.setAttribute("r", x.name === S.open ? 8 : 6);
      c.setAttribute("fill", x.pareto ? "#1d7a5a" : "transparent"); c.setAttribute("stroke", x.pareto ? "#1d7a5a" : "#6d3fd1"); c.setAttribute("stroke-width", "2");
      var tt = document.createElementNS(ns, "title"); tt.textContent = x.name; g.appendChild(tt); g.appendChild(c);
      if (x.pareto) txt(X(x.mesos_hr.net) + 9, Y(x.exp_hr.sustainable) + 4, x.name.length > 26 ? x.name.slice(0, 25) + "…" : x.name);
      var pick = function () { onPick(x); }; g.addEventListener("click", pick); g.addEventListener("keydown", function (e) { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); pick(); } });
      svg.appendChild(g);
    });
    var w = el("div", "chart"); w.appendChild(svg);
    w.appendChild(el("p", "note", "Filled points are the best trade-offs: no other map gives both more EXP and more mesos. Pick one to see it."));
    return w;
  }
  function compareView(list) {
    var ms = S.cmp.map(function (n) { return list.filter(function (x) { return x.name === n; })[0]; }).filter(Boolean);
    if (ms.length < 2) return null;
    var c = el("section", "card"); c.setAttribute("aria-label", "Side-by-side comparison");
    c.appendChild(el("h3", null, "Side by side"));
    var t = el("table"), h = el("tr"); h.appendChild(el("th", null, "")); ms.forEach(function (m) { h.appendChild(el("th", null, m.name)); }); t.appendChild(h);
    var rows = [["EXP an hour", function (m) { return m.exp_hr.sustainable; }, 1], ["Net mesos an hour", function (m) { return m.mesos_hr.net; }, 1], ["Mesos dropped", function (m) { return m.mesos_hr.gross; }, 1], ["Drops at market", function (m) { return m.mesos_hr.market_dependent; }, 1], ["HP potion cost", function (m) { return m.mesos_hr.hp_cost; }, -1], ["MP potion cost", function (m) { return m.mesos_hr.mp_cost; }, -1], ["Mesos to start", function (m) { return m.start_capital; }, -1], ["Potions an hour", function (m) { return m.pots_hr; }, -1], ["Kills an hour", function (m) { return m.kills_hr; }, 1], ["Seconds a kill", function (m) { return m.kill && m.kill.sec_per_kill; }, -1]];
    rows.forEach(function (r) {
      if (ms.every(function (m) { return r[1](m) == null; })) return;
      var tr = el("tr"); tr.appendChild(el("td", null, r[0]));
      var vs = ms.map(r[1]), best = r[2] > 0 ? Math.max.apply(null, vs.filter(function (v) { return v != null; })) : Math.min.apply(null, vs.filter(function (v) { return v != null; }));
      vs.forEach(function (v) { var td = el("td", v === best ? "best" : ""); if (v == null) td.appendChild(el("span", "na", "n/a")); else td.textContent = r[0] === "Seconds a kill" || r[0] === "Potions an hour" ? v.toFixed(1) : short(v); tr.appendChild(td); });
      t.appendChild(tr);
    });
    var tr2 = el("tr"); tr2.appendChild(el("td", null, "Confidence")); ms.forEach(function (m) { tr2.appendChild(el("td", null, m.confidence)); }); t.appendChild(tr2);
    var g = el("div", "cmpgrid"); g.appendChild(t); c.appendChild(g);
    return c;
  }

  // ---------------------------------------------------------------- concept A
  // Three kinds of figure, never mixed up: unknown (we don't have it), zero (it is 0) and estimate (≈, the model's).
  function unk(why) { var s = el("span", "na", "not available"); if (why) s.title = why; return s; }
  function estN(n, unit, cls) { if (n == null || !isFinite(n)) return unk(); var s = el("span", "est" + (cls ? " " + cls : ""), (n === 0 ? "" : "≈") + short(n) + (unit || "")); if (n < 0) s.classList.add("neg"); s.title = n === 0 ? "Exactly zero" : "Estimate from the training model"; return s; }
  // the same monster can exist under two game ids with identical stats ("Jr. Boogie 1" and "Jr. Boogie 2"): one name
  function mobName(n) { var b = String(n).replace(/ \d+$/, ""); return b !== n && MODEL.world.mobs && MODEL.world.mobs[b + " 1"] ? b : n; }
  function mergedMobs(x) { var by = {}, out = []; x.mobs.forEach(function (m) { var k = mobName(m.name); if (by[k]) { by[k].count += m.count; return; } by[k] = Object.assign({}, m, { name: k }); out.push(by[k]); }); return out; }
  // what each objective needs, so a mode with nothing to compare never names a winner
  var NEEDS = {
    fastest: function (m) { return m.exp_hr.sustainable != null; },
    profit: function (m) { return m.mesos_hr.net != null; }, balanced: function (m) { return m.mesos_hr.net != null; }, self_sustaining: function (m) { return m.mesos_hr.net != null; },
    low_capital: function (m) { return m.start_capital != null; }, low_consumable: function (m) { return m.mesos_hr.total_cost != null || m.mesos_hr.hp_cost != null; },
    valuable_drops: function (m) { return m.jackpot_hr != null && m.jackpot_hr > 0; }
  };
  function splitByEvidence(list, obj) { var ok = [], no = [];
    if (list.length && list[0].rank && obj in list[0].rank) { list.forEach(function (m) { (m.rank[obj] != null ? ok : no).push(m); }); return { ok: ok, no: no }; } list.forEach(function (m) { (NEEDS[obj](m) ? ok : no).push(m); }); return { ok: ok, no: no }; }
  var MISSING_WHY = {
    profit: "We can't state profit for these maps: too few of their monsters have a known meso drop.",
    balanced: "Balanced needs profit, and we can't state profit for these maps yet.",
    self_sustaining: "We can't tell whether these maps pay for their potions: too few of their monsters have a known meso drop.",
    valuable_drops: "No rare drop with a known chance and price here.",
    low_capital: "We don't know what these maps cost to start.", low_consumable: "We don't know their potion use.", fastest: "No EXP figure."
  };
  function potLine(x) {
    var mh = x.mesos_hr, parts = [], su = x.supplies;
    if (su && su.hp) {
      if (su.hp.per_hr != null) parts.push("≈" + fmt(su.hp.per_hr) + " " + (su.hp.item || "HP potion") + (Math.round(su.hp.per_hr) === 1 ? "" : "s") + (su.hp.mesos_hr != null ? " (≈" + short(su.hp.mesos_hr) + ")" : " (price not available)"));
      if (su.mp && su.mp.per_hr) parts.push((su.mp.upper_bound ? "up to " : "") + "≈" + fmt(su.mp.per_hr) + " " + (su.mp.item || "MP potion") + (Math.round(su.mp.per_hr) === 1 ? "" : "s") + (su.mp.mesos_hr != null ? " (≈" + short(su.mp.mesos_hr) + ")" : " (price not available)"));
      if (su.ammo && su.ammo.per_hr) parts.push("≈" + fmt(su.ammo.per_hr) + " " + (su.ammo.item || "ammunition") + (su.ammo.mesos_hr != null ? " (≈" + short(su.ammo.mesos_hr) + (su.ammo.basis === "recharge" ? " to recharge" : "") + ")" : " (price not available)"));
      if (su.restock && su.restock.mesos_hr) parts.push("return scrolls ≈" + short(su.restock.mesos_hr));
      return parts.join(" + ");
    }
    if (x.pots_hr != null) parts.push("≈" + fmt(x.pots_hr) + " " + potName(x, Math.round(x.pots_hr)) + (mh.hp_cost != null ? " (≈" + short(mh.hp_cost) + ")" : ""));
    if (x.mp_pots_hr) parts.push("≈" + fmt(x.mp_pots_hr) + " " + (x.mp_pot_name || "MP potion") + (Math.round(x.mp_pots_hr) === 1 ? "" : "s") + (mh.mp_cost != null ? " (≈" + short(mh.mp_cost) + ")" : ""));
    return parts.join(" + ");
  }
  function confText(x) {
    var bits = [];
    (x.confidence_notes || []).forEach(function (n) { if (/legacy/.test(n)) bits.push("damage numbers use older formulas we haven't checked against the game yet"); else if (/stale/.test(n)) bits.push("prices are more than half a day old"); else bits.push(n); });
    if (!x.observed) bits.push("nobody has recorded a real session here yet");
    return (x.confidence === "high" ? "High confidence" : x.confidence === "medium" ? "Medium confidence" : "Low confidence") + (bits.length ? ": " + bits.join(", and ") + "." : ".");
  }
  // the next stop: walk up the levels with the same character until another map comes first for this objective
  function nextStop(top) {
    for (var L = S.lv + 1; L <= Math.min(S.lv + 20, 200); L++) {
      var c = Object.assign(character(), { level: L });
      var path = jobPath(S.aim || S.cls); if (path.length && MODEL.plan) { var j = path[path.length - 1]; if (path.length === 2 && L < 30) j = path[0]; if (L < 10) j = "Beginner"; c.class = j; }
      var r = MODEL.evaluate(c), sp = splitByEvidence(sorted(r.maps, S.obj), S.obj), b = sp.ok[0];
      if (b && b.name !== top.name) return { level: L, map: b };
      if (!b && L > S.lv + 1) return null;
    }
    return null;
  }
  function advanceNote() { var fam = (window.ClassicDmg.JOBS[S.cls] || {}).fam; if (S.cls === "Beginner" && S.lv < 10) return "1st job advancement opens at level 10."; if (fam === S.cls && S.cls !== "Beginner" && S.lv < 30) return "2nd job advancement opens at level 30."; return null; }
  function spawnThumb(x) { var p = spawnPlot(x, true); if (!p) return null; var s = p.querySelector("svg"); var w = el("div", "thumb"); w.appendChild(s); w.appendChild(el("small", null, "Where monsters spawn, to scale")); w.title = "Where monsters spawn on this map, to scale from the game files"; return w; }

  function cantRank(box, list, sp) {
    var c = el("section", "card hero nohero"); c.setAttribute("aria-labelledby", "best-h");
    c.appendChild(el("div", "kick", OBJ[S.obj].name));
    var h = el("h2", null, "We can't rank these maps by " + OBJ[S.obj].name.toLowerCase() + " yet"); h.id = "best-h"; c.appendChild(h);
    c.appendChild(el("p", null, (MISSING_WHY[S.obj] || "") + " That's true for all " + list.length + " maps that fit you, so there is no fair winner to show. They're listed below by EXP, unnumbered."));
    var acts = el("div", "acts");
    var alt = (R.objective_status && R.objective_status.alternative) || "fastest", a1 = el("button", "act", "Rank by " + OBJ[alt].name.toLowerCase() + " instead"); a1.type = "button"; a1.addEventListener("click", function () { S.obj = alt; go(); }); acts.appendChild(a1);
    var a2 = el("button", "act ghost", "Show what we can count for each map"); a2.type = "button"; a2.addEventListener("click", function () { S.partial = true; S.obj = "fastest"; go(); }); acts.appendChild(a2);
    c.appendChild(acts); box.appendChild(c);
  }

  function renderA(box, list) {
    if (!list.length) {
      var n0 = el("section", "card hero nohero"); n0.appendChild(el("h2", null, "No map near level " + S.lv + " suits this character yet"));
      n0.appendChild(el("p", null, "Every map that fits your level has a common monster you'd miss too often or take too long to kill."));
      var a0 = el("div", "acts"), g0 = el("button", "act", "Try well-equipped gear"); g0.type = "button"; g0.addEventListener("click", function () { S.preset = "well"; go(); }); a0.appendChild(g0); n0.appendChild(a0); box.appendChild(n0); return;
    }
    var sp = splitByEvidence(list, S.obj);
    if (!sp.ok.length) { cantRank(box, list, sp); renderList(box, [], list, ""); return; }
    var top = sp.ok[0], mh = top.mesos_hr;
    var hero = el("section", "card hero"); hero.setAttribute("aria-labelledby", "best-h"); hero.dataset.map = top.name;
    hero.appendChild(el("div", "kick", "Best for you · " + OBJ[S.obj].name));
    var h2 = el("h2", null, top.name); h2.id = "best-h"; hero.appendChild(h2);
    var sub = el("div", "where"); sub.appendChild(document.createTextNode(top.region + (top.near_town ? " · nearest town " + top.near_town : ""))); hero.appendChild(sub);

    var k = el("div", "kpis");
    var need = MODEL.expToNext ? MODEL.expToNext(S.lv) : null, hrs = need != null && top.exp_hr.sustainable ? need * (1 - S.exppct / 100) / top.exp_hr.sustainable : null;
    function kpi(label, node, note) { var c = el("div", "kpi"); c.appendChild(el("small", null, label)); var n = el("div", "num"); n.appendChild(node); c.appendChild(n); if (note) c.appendChild(el("span", "kn", note)); k.appendChild(c); }
    kpi("EXP an hour", estN(top.exp_hr.sustainable), top.exp_hr.conservative != null ? "≈" + short(top.exp_hr.conservative) + " if others share the map" : null);
    var wr = mh.with_reported || null, wrNet = wr && wr.net != null && (mh.net == null || Math.round(wr.net) !== Math.round(mh.net)) ? wr.net : null;
    kpi("Profit an hour", mh.net != null ? estN(mh.net, null, "meso") : unk("Too few of these monsters have a measured meso drop"), (mh.net != null ? "after potions; rare drops not counted" : mh.net_status === "costs_incomplete" ? "a supply here has no price yet" : mh.net_status === "income_and_costs_incomplete" ? "income and a supply price aren't known" : "too few measured meso drops here") +
      (wrNet != null ? ". ≈" + short(wrNet) + " if players' reported meso drops are right (unconfirmed)" : ""));
    var su0 = top.supplies || {}, potM = su0.hp ? (su0.hp.mesos_hr != null ? su0.hp.mesos_hr : 0) + ((su0.mp || {}).mesos_hr || 0) : (mh.total_cost != null ? mh.total_cost : mh.hp_cost);
    kpi("Potions an hour", top.pots_hr != null ? estN(top.pots_hr, " " + potName(top, Math.round(top.pots_hr))) : unk(), (potM != null ? "≈" + short(potM) + " mesos" + (top.mp_pots_hr ? " with " + (top.mp_upper_bound ? "up to " : "") + "≈" + fmt(top.mp_pots_hr) + " " + (top.mp_pot_name || "MP potion") + (Math.round(top.mp_pots_hr) === 1 ? "" : "s") : "") : null));
    var xs = MODEL.expStatus ? MODEL.expStatus(S.lv) : null;
    kpi("Time to next level", hrs != null ? estN(hrs, " h") : unk("We don't have an EXP table for this level yet"), hrs != null ? (xs === "PROVISIONAL_UNVERIFIED" ? "estimate; the EXP this level needs is still unverified" : "estimate; EXP per level not yet confirmed in game") : "needs the official EXP table");
    var th = spawnThumb(top); if (th) k.appendChild(th);
    hero.appendChild(k);

    // why it won, in plain words, against the runner-up for this objective
    var why = el("ul", "whylist"), second = sp.ok[1], key = (R.model !== "stand-in" && OBJ_REAL[S.obj] ? OBJ_REAL[S.obj] : OBJ[S.obj]).key;
    var lead = { fastest: "Most EXP an hour", profit: "Highest profit an hour", balanced: "Best mix of EXP and profit", self_sustaining: "Fastest map that pays for its own potions", low_capital: "Cheapest to start", low_consumable: "Lowest potion spend", valuable_drops: "Best rare drops" }[S.obj];
    var li1 = el("li"); li1.appendChild(el("b", null, lead)); li1.appendChild(document.createTextNode(" of the " + sp.ok.length + " maps we can compare" + (second ? ", ahead of " + second.name + (S.obj === "fastest" ? " (≈" + short(second.exp_hr.sustainable) + ")" : S.obj === "profit" || S.obj === "self_sustaining" ? " (≈" + short(second.mesos_hr.net) + ")" : "") : "") + ".")); why.appendChild(li1);
    if (top.kill && top.kill.attack) why.appendChild(el("li", null, top.kill.attack + " takes " + top.kill.hits_to_kill + (top.kill.hits_to_kill === 1 ? " hit" : " hits") + " per " + mobName(top.kill.main_mob) + (top.kill.hit_chance != null && top.kill.hit_chance < 0.995 ? ", landing " + pct(top.kill.hit_chance) + " of the time" : "") + "."));
    var bas = R.objective_status && R.objective_status.basis;
    if (bas && bas !== "all supplies") why.appendChild(el("li", "basis", "Ranked on potions and travel only: we don't have a price for your " + (/ammunition/.test(bas) ? "ammunition" : "supplies") + "."));
    var alt = whyRank(sp.ok, top, S.obj); if (alt) why.appendChild(el("li", "alt", alt.replace(/^What would change it: /, "Trade-off: ")));
    hero.appendChild(why);

    // getting in: the actual requirements, beside the answer
    var req = (top.eligibility && (top.eligibility.requirements || []).length ? top.eligibility.requirements : (top.eligibility && top.eligibility.reasons) || []).map(function (r) { return r.text + (r.cost ? " (" + fmt(r.cost) + " mesos)" : ""); });
    var acc = el("p", "access"); acc.appendChild(el("b", null, "Getting in: ")); acc.appendChild(document.createTextNode(req.length ? req.join("; ") + "." : "walk in, no requirements.")); hero.appendChild(acc);

    // money: reliable and lucky kept apart; supplies in quantity and mesos; can you afford it
    var money = el("div", "money");
    var r1 = el("p"); r1.appendChild(el("b", null, "Money: "));
    if (mh.net != null) {
      r1.appendChild(document.createTextNode("steady income ≈" + short(mh.liquid != null ? mh.liquid : mh.gross) + " an hour"));
      if (potLine(top)) r1.appendChild(document.createTextNode(", minus " + potLine(top)));
      r1.appendChild(document.createTextNode(" = ≈" + short(mh.net) + "."));
    } else {
      var inc = mh.counted_income != null ? mh.counted_income : mh.liquid;
      r1.appendChild(document.createTextNode("we can't give a profit here. " + (inc != null ? "Income we can count: ≈" + short(inc) + " an hour" + (mh.income_coverage != null && mh.income_coverage < 0.995 ? ", from the " + pct(mh.income_coverage) + " of kills whose drops we know" : "") + ". " : "") + (potLine(top) ? "Spending: " + potLine(top) + "." : "")));
      if (mh.net_status && /costs/.test(mh.net_status)) r1.appendChild(document.createTextNode(" Some costs are missing too, so these two can't be subtracted."));
    }
    money.appendChild(r1);
    var hpl = top.hp_lost_hr != null ? top.hp_lost_hr : (top.pots_hr != null ? top.pots_hr * (((MODEL.world.pots || {})[top.pot_name] || {}).hp || 0) : null);
    var tch = top.supplies && top.supplies.hp && top.supplies.hp.touch;
    if (tch && tch.touch_rate != null) {
      money.appendChild(el("p", "note", "Potion use is a rough estimate, not yet measured in play: it assumes " + (tch.monster ? mobName(tch.monster) : "a monster") + " touches you on " + pct(tch.touch_rate) + " of kills" + (tch.hit_chance != null ? ", landing " + pct(tch.hit_chance) + " of the time" : "") + (tch.damage_per_touch != null ? " for about " + fmt(tch.damage_per_touch) + " damage" : "") + (hpl && top.kills_hr ? " (about " + fmt(hpl / top.kills_hr) + " HP per kill)" : "") + ". Every " + (tch.class_family || "job in this family") + " gets the same rate, ranged or melee, until someone records a real session." + (top.mp_upper_bound ? " MP is an upper limit because natural MP recovery isn't counted." : "")));
    } else if (hpl && top.kills_hr) { var spend = (top.supplies && top.supplies.hp ? (top.supplies.hp.mesos_hr || 0) + ((top.supplies.mp || {}).mesos_hr || 0) : mh.hp_cost), inc2 = mh.liquid != null ? mh.liquid : mh.counted_income;
      money.appendChild(el("p", "note", "Potion use is a rough estimate, not yet measured in play: it assumes you lose about " + fmt(hpl / top.kills_hr) + " HP per kill (≈" + short(hpl) + " HP an hour)" + (top.mp_upper_bound ? ", and MP is an upper limit because natural MP recovery isn't counted" : "") + "." + (spend != null && inc2 != null && spend > inc2 ? " At that rate potions cost more than the income we can count here." : ""))); }
    if (wr && wr.reported_meso_hr) money.appendChild(el("p", "note reported", "Reported, not measured: players have reported meso drops for monsters here that nobody has measured. Counting them adds ≈" + short(wr.reported_meso_hr) + " an hour" + (wr.net != null ? ", for ≈" + short(wr.net) + " profit an hour" : "") + (wr.reported_share_of_liquid != null ? " (" + pct(wr.reported_share_of_liquid) + " of that income rests on the reports)" : "") + ". The profit above leaves them out."));
    if (mh.rare_expected) money.appendChild(el("p", "note", "Lucky drops could add ≈" + short(mh.rare_expected) + " an hour on average, but most hours drop none, so they're not in the profit."));
    if (top.start_capital == null && top.supplies) {
      var miss = ["hp", "mp", "ammo"].map(function (k) { return top.supplies[k]; }).filter(function (x) { return x && x.per_hr && x.mesos_hr == null; }).map(function (x) { return x.item; });
      money.appendChild(el("p", "note", "To start: not available" + (miss.length ? ", because we don't have a price for " + miss.join(" or ") : "") + ". So we can't check whether you can afford it."));
    }
    if (top.start_capital != null) {
      var have = S.mesos, af = el("p", have == null ? "note" : have >= top.start_capital ? "note ok" : "note bad");
      af.textContent = "To start: ≈" + short(top.start_capital) + " mesos of supplies." + (have == null ? " Enter your mesos under More to check you can afford it." : have >= top.start_capital ? " You have enough." : " You have " + short(have) + ", so you can't start here yet.");
      money.appendChild(af);
      if (have != null && have < top.start_capital) {
        var cheap = sp.ok.filter(function (m) { return m.start_capital != null && m.start_capital <= have; })[0] || list.filter(function (m) { return m.start_capital != null && m.start_capital <= have; }).sort(function (a, b) { return (b.exp_hr.sustainable || 0) - (a.exp_hr.sustainable || 0); })[0];
        var ap = el("p", "afford");
        if (cheap) { ap.appendChild(el("b", null, "You can afford: ")); var cb2 = el("button", "linkish", cheap.name); cb2.type = "button"; cb2.addEventListener("click", function () { S.open = cheap.name; render(); var r = document.querySelector('.row[data-map="' + CSS.escape(cheap.name) + '"]'); if (r) r.scrollIntoView({ block: "center" }); }); ap.appendChild(cb2); ap.appendChild(document.createTextNode(" (≈" + short(cheap.exp_hr.sustainable) + " EXP an hour, ≈" + short(cheap.start_capital) + " to start)" + (cheap.mesos_hr.net != null ? ", profit ≈" + short(cheap.mesos_hr.net) + " an hour." : ", profit not available.") + " Earn the rest there first.")); }
        else { ap.className = "afford none"; ap.appendChild(document.createTextNode("No map that fits you can be started with " + short(have) + " mesos. You need at least ≈" + short(Math.min.apply(null, list.map(function (m) { return m.start_capital == null ? Infinity : m.start_capital; }))) + " for potions, or train without potions where monsters barely hit you."));}
        money.appendChild(ap);
      }
    }
    hero.appendChild(money);
    hero.appendChild(mobChips(top));
    var cf = el("p", "conf " + (top.confidence || "low")); cf.textContent = confText(top); hero.appendChild(cf);

    // what comes next
    var nx = nextStop(top), adv = advanceNote(), nb = el("p", "next");
    nb.appendChild(el("b", null, "Next: "));
    nb.appendChild(document.createTextNode((nx ? "from level " + nx.level + ", move to " + nx.map.name + "." : "stay here for the next levels.") + (adv ? " " + adv : "")));
    var pl = el("button", "linkish", "See the full level plan"); pl.type = "button"; pl.addEventListener("click", function () { S.tab = "plan"; if (S.target <= S.lv) S.target = S.lv + 10; go(); }); nb.appendChild(document.createTextNode(" ")); nb.appendChild(pl);
    hero.appendChild(nb);
    var hw = el("button", "showmore", S.open === top.name ? "Hide the details" : "How this is worked out"); hw.type = "button"; hw.setAttribute("aria-expanded", String(S.open === top.name));
    hw.addEventListener("click", function () { S.open = S.open === top.name ? "" : top.name; render(); var r = document.querySelector('.row[data-map="' + CSS.escape(top.name) + '"]'); if (r && S.open) r.scrollIntoView({ block: "start" }); });
    hero.appendChild(hw);
    box.appendChild(hero);
    renderList(box, sp.ok, sp.no, sp.ok.length + " maps ranked by " + OBJ[S.obj].name.toLowerCase());
  }

  function listRow(lc, x, i, mxE, mxN) {
    var r = el("div", "row" + (S.open === x.name ? " open" : "")); r.dataset.map = x.name;
    r.appendChild(el("span", "rk", i == null ? "–" : String(i + 1)));
    var nm = el("div", "nm"), b = el("button", null, x.name); b.type = "button"; b.setAttribute("aria-expanded", String(S.open === x.name));
    b.addEventListener("click", function () { S.open = S.open === x.name ? "" : x.name; render(); });
    nm.appendChild(b); nm.appendChild(el("small", null, (x.near_town || x.region) + (x.eligibility && x.eligibility.status !== "accessible" ? " · " + (x.eligibility.status === "unknown" ? "way in not confirmed" : "has requirements") : ""))); r.appendChild(nm);
    var e = el("div", "v e"); e.appendChild(el("small", null, "EXP/h")); var eb = el("b"); eb.appendChild(estN(x.exp_hr.sustainable)); e.appendChild(eb); var be = el("div", "barx"), bi = el("i"); bi.style.width = Math.round((x.exp_hr.sustainable || 0) / mxE * 100) + "%"; be.appendChild(bi); e.appendChild(be); r.appendChild(e);
    var m = el("div", "v m"); m.appendChild(el("small", null, "Profit/h")); var mb = el("b", "meso");
    if (x.mesos_hr.net != null) mb.appendChild(estN(x.mesos_hr.net)); else { mb.appendChild(val(null)); if (S.partial && (x.mesos_hr.counted_income != null || x.mesos_hr.net_counted_part != null)) m.appendChild(el("small", "part", x.mesos_hr.counted_income != null ? "counted part: income ≈" + short(x.mesos_hr.counted_income) + (x.mesos_hr.known_costs != null ? ", costs ≈" + short(x.mesos_hr.known_costs) : "") : "counted part ≈" + short(x.mesos_hr.net_counted_part))); }
    m.appendChild(mb); var bm = el("div", "barx"), bmi = el("i"); bmi.style.width = Math.max(0, Math.round((x.mesos_hr.net || 0) / mxN * 100)) + "%"; bm.appendChild(bmi); m.appendChild(bm); r.appendChild(m);
    var p = el("div", "v p"); p.appendChild(el("small", null, "Potion cost/h")); var pb = el("b"), pc = x.supplies && x.supplies.hp ? (x.supplies.hp.mesos_hr == null ? null : x.supplies.hp.mesos_hr + ((x.supplies.mp || {}).mesos_hr || 0)) : x.mesos_hr.total_cost != null ? x.mesos_hr.total_cost : x.mesos_hr.hp_cost; pb.appendChild(pc != null ? estN(pc) : unk()); p.appendChild(pb); r.appendChild(p);
    var cl = el("label", "cmp"), cb = el("input"); cb.type = "checkbox"; cb.checked = S.cmp.indexOf(x.name) >= 0; cb.setAttribute("aria-label", "Compare " + x.name);
    cb.addEventListener("change", function () { var j = S.cmp.indexOf(x.name); if (cb.checked && j < 0) { S.cmp.push(x.name); if (S.cmp.length > 3) S.cmp.shift(); } else if (!cb.checked && j >= 0) S.cmp.splice(j, 1); render(); });
    cl.appendChild(cb); cl.appendChild(document.createTextNode("Compare")); r.appendChild(cl);
    lc.appendChild(r);
    if (S.open === x.name) lc.appendChild(detail(x));
  }
  function renderList(box, ok, no, title) {
    var all = ok.concat(no);
    var lc = el("section", "card list"); lc.setAttribute("aria-label", "Ranked maps");
    var lh = el("div", "lh"); lh.appendChild(el("h3", null, ok.length ? title : all.length + " maps that fit you, fastest first")); lh.appendChild(el("span", "note", "Tick two or three to compare")); lc.appendChild(lh);
    var mxE = Math.max.apply(null, all.map(function (x) { return x.exp_hr.sustainable || 0; })) || 1, mxN = Math.max.apply(null, all.map(function (x) { return x.mesos_hr.net || 0; })) || 1;
    var rows = ok.length ? ok : sorted(no, "fastest"), show = S.showAll ? rows : rows.slice(0, 10);
    show.forEach(function (x, i) { listRow(lc, x, ok.length ? i : null, mxE, mxN); });
    if (rows.length > 10) { var sm = el("button", "showmore", S.showAll ? "Show the top 10" : "Show all " + rows.length); sm.type = "button"; sm.addEventListener("click", function () { S.showAll = !S.showAll; render(); }); lc.appendChild(sm); }
    box.appendChild(lc);
    if (ok.length && no.length) {
      var d = el("details", "sec noev"); d.appendChild(el("summary", null, "Not enough data to rank by " + OBJ[S.obj].name.toLowerCase() + " (" + no.length + ")")); var di = el("div", "in");
      di.appendChild(el("p", "note", MISSING_WHY[S.obj] || "")); var l2 = el("div", "list"); sorted(no, "fastest").slice(0, 15).forEach(function (x) { listRow(l2, x, null, mxE, mxN); }); di.appendChild(l2); d.appendChild(di); box.appendChild(d);
    }
    var cv = compareView(all); if (cv) box.appendChild(cv);
    var tr = el("details", "sec"); tr.appendChild(el("summary", null, "EXP against profit: every map on one chart")); var ti = el("div", "in"); ti.appendChild(tradeoffChart(all, function (x) { S.open = x.name; render(); var r = document.querySelector('.row[data-map="' + CSS.escape(x.name) + '"]'); if (r) r.scrollIntoView({ block: "center" }); })); tr.appendChild(ti); box.appendChild(tr);
    if (S.cmp.length) { var tray = el("div", "tray"); tray.setAttribute("role", "status"); tray.appendChild(el("span", null, S.cmp.length + " picked: " + S.cmp.join(", "))); var clr = el("button", "x", "Clear"); clr.type = "button"; clr.addEventListener("click", function () { S.cmp = []; render(); }); tray.appendChild(clr); box.appendChild(tray); }
  }

  // ---------------------------------------------------------------- concept B
  function renderB(box, list) {
    if (!list.length) { box.appendChild(el("div", "card note", "No map near level " + S.lv + " passes the hit and kill bar for this build.")); return; }
    if (!S.open || !list.some(function (x) { return x.name === S.open; })) S.open = list[0].name;
    var g = el("div", "bgrid"), main = el("div"), side = el("aside", "side");
    var wr = el("div", "wrapx"), t = el("table", "wtable"), h = el("tr");
    var cols = [["#", null], ["Map", null], ["EXP/h", "fastest"], ["Net/h", "profit"], ["Dropped/h", null], ["Drops/h", null], ["HP cost/h", "low_capital"], ["Pots/h", "low_consumable"], ["s/kill", null], ["Conf.", null]];
    cols.forEach(function (c) { var th = el("th", null, c[0]); if (c[1]) { th.tabIndex = 0; th.setAttribute("aria-sort", S.obj === c[1] ? "descending" : "none"); th.addEventListener("click", function () { S.obj = c[1]; go(); }); th.addEventListener("keydown", function (e) { if (e.key === "Enter") { S.obj = c[1]; go(); } }); } h.appendChild(th); });
    var thead = el("thead"); thead.appendChild(h); t.appendChild(thead); var tb = el("tbody");
    list.forEach(function (x, i) {
      var r = el("tr", x.name === S.open ? "sel" : ""); r.tabIndex = 0; r.setAttribute("aria-selected", String(x.name === S.open));
      var cells = [String(i + 1), x.name + (x.pareto ? " ◆" : ""), short(x.exp_hr.sustainable), x.mesos_hr.net, x.mesos_hr.gross, x.mesos_hr.market_dependent, x.mesos_hr.hp_cost, x.pots_hr != null ? x.pots_hr.toFixed(0) : "?", x.kill ? x.kill.sec_per_kill.toFixed(2) : "?", x.confidence];
      cells.forEach(function (c, j) { var td = el("td"); if (typeof c === "number" || c === null) td.appendChild(val(c)); else td.textContent = c; if (j === 3) td.className = "meso"; r.appendChild(td); });
      var pick = function () { S.open = x.name; render(); }; r.addEventListener("click", pick); r.addEventListener("keydown", function (e) { if (e.key === "Enter") pick(); });
      tb.appendChild(r);
    });
    t.appendChild(tb); wr.appendChild(t); main.appendChild(wr);
    main.appendChild(el("p", "note", "◆ best trade-off. Click a column heading to rank by it. " + objLine(S.obj)));
    var sel = list.filter(function (x) { return x.name === S.open; })[0];
    var ch = el("section", "card"); ch.appendChild(el("h3", null, "Trade-offs")); ch.appendChild(tradeoffChart(list, function (x) { S.open = x.name; render(); })); side.appendChild(ch);
    if (sel) side.appendChild(detail(sel));
    g.appendChild(main); g.appendChild(side); box.appendChild(g);
  }

  // ---------------------------------------------------------------- level plan
  // the job path the planner advances along: a 2nd job came from its family's 1st job; a Beginner's later job isn't known
  function jobPath(cls) {
    var J = window.ClassicDmg.JOBS[cls]; if (!J || cls === "Beginner") return [];
    return J.fam === cls ? [cls] : [J.fam, cls];
  }
  function renderPlanReal() {
    var v = $("v-plan"); v.textContent = "";
    var card = el("section", "card plan"), ch = Object.assign(character(), { path: jobPath(S.aim || S.cls) });
    // a character below its job's level plans from the job it has now: the path advances it on the way
    card.appendChild(el("h2", null, "Level " + S.lv + " to " + S.target + " · " + S.cls));
    var main = MODEL.plan(ch, S.target, S.obj);
    if (main.status === "invalid_input" || main.status === "unsupported_level") { card.appendChild(el("div", "warnbox", main.route_status === "invalid_advancement" ? "That job path isn't possible: " + (main.invalid || []).join("; ") + "." : "Check your entries: " + (main.invalid || [main.reason]).join("; ") + ".")); v.appendChild(card); return; }
    var to = MODEL.expToNext ? MODEL.expToNext(S.lv) : null;
    if (to != null) card.appendChild(el("p", "note", "Hours are estimates: the EXP each level needs comes from a table players publish, not yet confirmed in game" + (S.target > 89 ? ", and the values for levels 90 to 99 are still unverified" : "") + "."));
    if (to == null && main.route_status !== "insufficient_game_data") card.appendChild(el("div", "warnbox", "We can't show hours yet: we're still confirming how much EXP each level needs. Until then this plan shows where to train and what each stop gives an hour, not how long each stop takes."));
    // money along the route: the model buys supplies before it earns, so a route you can't pay for stops being a plan
    var inf = main.infeasible, rt = main.route_type, rs3 = main.route_status, stop = main.stopped_at;
    // plan/3: one of nine route classes. Steps from stopped_at on are illustration only, with no balances.
    var STOPWHY = { insufficient_game_data: "We can't count on this route past level " + (stop && stop.level) + " yet: we don't have an approved table of how much EXP each level needs, so we can't tell how long each stop takes or how your mesos change. The stops below show where to train, for illustration.",
      no_eligible_location: "No map fits from level " + (stop && stop.level) + " on, so the route stops there.", invalid_advancement: "That job change isn't possible: " + (stop && stop.why) + ".",
      unsupported_level: "The route stops at level " + (stop && stop.level) + ": that's Classic World's level cap.", incomplete_route: "The route stops at level " + (stop && stop.level) + ": " + (stop && stop.why) + "." };
    if (rs3 && STOPWHY[rs3]) card.appendChild(el("div", "warnbox stopbox", STOPWHY[rs3]));
    if (rs3 === "conditional" && main.conditions && main.conditions.length) card.appendChild(el("p", "note payable", "You can pay for this route if you also make " + main.conditions.map(function (c) { return c.what.replace(" -> ", " → ") + " at level " + c.level; }).join(", ") + "."));
    if (rs3 === "illustrative") rt = "unfunded_unchecked";
    if (inf) {
      var ib = el("div", "warnbox infeasible");
      ib.appendChild(el("b", null, "You can't pay for this route at level " + inf.level + ". "));
      ib.appendChild(document.createTextNode((inf.at_hours ? "You'd run out of potion money after about " + inf.at_hours + " hours. " : "You'd have " + short(inf.available) + " mesos, ") + (inf.minimum_to_start ? "and the cheapest map to start, " + inf.minimum_to_start.map_key + ", needs ≈" + short(inf.minimum_to_start.mesos) + " for supplies. " : inf.minimum_funding != null ? "and you need at least ≈" + short(inf.minimum_funding) + ". " : "") + "Stops after this point are shown for illustration only, with no money figures."));
      card.appendChild(ib);
    } else if (rt === "unfunded_unchecked") card.appendChild(el("p", "note unchecked", "This route isn't checked against your mesos yet, so it shows where to train but not whether you can pay for it. Enter your mesos under More to check each stop."));
    else if (rt === "executable") { var endM = main.end_mesos != null ? main.end_mesos : ((main.steps || []).slice(-1)[0] || {}).mesos_at_end; card.appendChild(el("p", "note payable", "You can pay to start this route and keep buying potions all the way" + (endM != null ? ", ending with ≈" + short(endM) + " mesos" : "") + ". These are estimates from the training model.")); }
    else if (rt === "executable_with_unknown_money") card.appendChild(el("p", "note payable", "You can pay to start this route. Mesos after each stop " + (to == null ? "aren't available yet, because they need the hours each stop takes." : "are a floor (at least this much) or not available where we can't count all the income.")));
    var t = el("table", "seg-t"), h = el("tr");
    ["Levels", "Train at", "Job", "EXP/h", "Profit/h", "Mesos after", "Time here"].forEach(function (x) { h.appendChild(el("th", null, x)); }); t.appendChild(h);
    var prevJob = null, offIdx = -1;
    if (stop) main.steps.some(function (st, i) { if (st.to > stop.level || st.from >= stop.level) { offIdx = i; return true; } return false; });
    main.steps.forEach(function (st, i) {
      if (prevJob && st.job !== prevJob) { var jr = el("tr", "jobrow"), jc = el("td", null, "Level " + st.from + ": job advancement to " + st.job); jc.colSpan = 7; jr.appendChild(jc); t.appendChild(jr); }
      prevJob = st.job;
      var r = el("tr", (i === 0 ? "here" : i === 1 ? "nextstop" : "") + (st.illustrative && rt !== "unfunded_unchecked" ? " illus" : "")); r.appendChild(el("td", null, (i === 0 ? "Now: " : i === 1 ? "Next: " : "") + st.from + "–" + st.to));
      var nm = el("td"); nm.appendChild(el("span", "mapn", st.map_key || "(no map fits)"));
      // a stop that can't be counted on gets a mark only where the route changes from dependable to illustration; a route
      // that can't be counted on from its first level says so once, in the box above
      var mark = st.illustrative && rt !== "unfunded_unchecked" && (inf ? true : stop ? (i === offIdx && stop.level > S.lv) : true);
      if (mark) nm.appendChild(el("span", "adv-mark", stop && !inf ? "from here: illustration only" : "illustration only")); else if (st.funded === false) nm.appendChild(el("span", "adv-mark", "can't afford yet")); r.appendChild(nm);
      r.appendChild(el("td", null, st.job));
      var lv0 = (st.levels || [])[0] || {};
      var e1 = el("td", "n"); e1.appendChild(estN(st.exp_hr_range ? st.exp_hr_range[0] : st.exp_hr)); if (st.exp_hr_range && st.exp_hr_range[1] !== st.exp_hr_range[0]) e1.appendChild(document.createTextNode("–" + short(st.exp_hr_range[1]))); r.appendChild(e1);
      var m = el("td", "n meso"); m.appendChild(estN(lv0.net_mesos_hr != null ? lv0.net_mesos_hr : st.net_mesos_hr)); r.appendChild(m);
      var ma = el("td", "n"); if (st.illustrative) ma.appendChild(el("span", "na", "—")); else if (st.mesos_at_end != null) ma.appendChild(estN(st.mesos_at_end)); else { var fl = (st.levels || []).map(function (l) { return l.mesos_floor_at_end; }).filter(function (x) { return x != null; }).pop(); if (fl != null) ma.appendChild(el("span", "est", "at least ≈" + short(fl))); else ma.appendChild(el("span", "na", "not available")); } r.appendChild(ma);
      var tt = el("td", "n"); if (st.hours != null) tt.textContent = "≈" + (st.hours < 1 ? Math.round(st.hours * 60) + " min" : st.hours.toFixed(1) + " h"); else tt.appendChild(el("span", "na", "not available yet")); r.appendChild(tt);
      t.appendChild(r);
      if (st.chosen_for && st.chosen_for !== S.obj) { var n = el("tr"); var c = el("td", "note", "Chosen for " + (OBJ[st.chosen_for] ? OBJ[st.chosen_for].name.toLowerCase() : st.chosen_for.replace(/_/g, " ")) + ": nothing here can be compared by " + OBJ[S.obj].name.toLowerCase() + "."); c.colSpan = 7; n.appendChild(c); t.appendChild(n); }
    });
    card.appendChild(el("p", "note", "Planned for: " + OBJ[S.obj].name + (ch.path.length ? ". Job path: " + ["Beginner"].concat(ch.path).join(" → ") + " (1st job at 10, 2nd at 30)" : S.cls === "Beginner" ? ". The plan keeps you a Beginner: pick the job you'll take to plan past level 10" : "") + "."));
    var wrap = el("div", "wrapx"); wrap.appendChild(t); card.appendChild(wrap);
    (main.warnings || []).forEach(function (w) { card.appendChild(el("p", "note", w)); });
    var rs = el("div", "routes");
    [["fastest", "Fastest route"], ["profit", "Most profitable route"], ["balanced", "Balanced route"], ["self_sustaining", "Self-funded route"]].forEach(function (x) {
      var pl = MODEL.plan(ch, S.target, x[0]), c = el("div", "card route"); c.appendChild(el("h3", null, x[1]));
      if (pl.status !== "ok") { c.appendChild(el("p", "note", "Not available.")); rs.appendChild(c); return; }
      var RS = { executable: "You can pay for every stop.", conditional: "You can pay for every stop, with a job change on the way.", illustrative: "Not checked against your mesos.", insufficient_funds: "Not affordable from level " + (pl.stopped_at && pl.stopped_at.level) + ": illustration only from there.",
        insufficient_game_data: "Where to train only: no EXP table yet, so no hours or money.", no_eligible_location: "Stops at level " + (pl.stopped_at && pl.stopped_at.level) + ": no map fits.", invalid_advancement: "That job change isn't possible.", unsupported_level: "Stops at the level cap.", incomplete_route: "Stops at level " + (pl.stopped_at && pl.stopped_at.level) + "." };
      if (pl.route_status && RS[pl.route_status]) c.appendChild(el("p", "note", RS[pl.route_status])); else
      c.appendChild(el("p", "note", pl.route_type === "executable" ? "You can pay for every stop." : pl.route_type === "illustrative_after_infeasible" ? "Not affordable from level " + pl.infeasible.level + ": illustration only from there." : pl.route_type === "executable_with_unknown_money" ? "Affordable at the start; later money not fully known." : "Not checked against your mesos."));
      var ol = el("ol");
      (pl.steps || []).forEach(function (st) { var li = el("li"); li.appendChild(el("b", null, st.from + "–" + st.to + " ")); li.appendChild(document.createTextNode(st.map_key || "(no map fits)")); if (st.illustrative && pl.route_type !== "unfunded_unchecked" && pl.route_status !== "illustrative" && pl.route_status !== "insufficient_game_data") li.appendChild(el("span", "adv-mark", "illustration")); else if (st.funded === false) li.appendChild(el("span", "adv-mark", "can't afford yet")); ol.appendChild(li); });
      c.appendChild(ol); rs.appendChild(c);
    });
    card.appendChild(rs);
    v.appendChild(card);
  }
  function renderPlan() {
    if (MODEL.plan) return renderPlanReal();
    var v = $("v-plan"); v.textContent = "";
    var card = el("section", "card plan");
    card.appendChild(el("h2", null, "Level " + S.lv + " to " + S.target + " · " + S.cls));
    var to = MODEL.expToNext ? MODEL.expToNext(S.lv) : null;
    if (to == null) card.appendChild(el("div", "warnbox", "We can't show hours yet: we're still confirming how much EXP each level needs. Until then this plan shows where to train and what each stop gives an hour, not how long each stop takes."));
    var cache = {}, ev = function (L) { if (!cache[L]) cache[L] = MODEL.evaluate(Object.assign(character(), { level: L, island_status: S.cls === "Beginner" ? S.island : "left" })); return cache[L]; };
    function route(obj) {
      var segs = [];
      for (var L = S.lv; L < S.target && L <= 200; L++) {
        var r = ev(L), ranked = sorted(r.maps, obj), best = ranked[0];
        var last = segs[segs.length - 1], k = OBJ[obj].key;
        // stay put unless another map is clearly better: a 5% margin on the objective stops back-and-forth moves
        if (last && best) { var cur = r.maps.filter(function (m) { return m.name === last.name; })[0]; if (cur && k(cur) != null && k(best) != null && k(best) <= k(cur) * (k(cur) >= 0 ? 1.05 : 0.95)) best = cur; }
        var name = best ? best.name : "(no map passes)";
        if (last && last.name === name) { last.to = L + 1; last.n++; last.e += best ? best.exp_hr.sustainable : 0; last.m += best && best.mesos_hr.net != null ? best.mesos_hr.net : 0; }
        else segs.push({ name: name, from: L, to: L + 1, n: 1, e: best ? best.exp_hr.sustainable : 0, m: best && best.mesos_hr.net != null ? best.mesos_hr.net : 0, neg: best && best.mesos_hr.net < 0 });
      }
      return segs;
    }
    var main = route(S.obj), t = el("table", "seg-t"), h = el("tr");
    ["Levels", "Train at", "EXP/h (avg)", "Net mesos/h (avg)", "Time here"].forEach(function (s) { h.appendChild(el("th", null, s)); }); t.appendChild(h);
    main.forEach(function (s) {
      var r = el("tr"); r.appendChild(el("td", null, s.from + "–" + s.to)); var nm = el("td", null, s.name); r.appendChild(nm);
      r.appendChild(el("td", "n", short(s.e / s.n))); var m = el("td", "n meso"); m.appendChild(val(s.m / s.n)); r.appendChild(m);
      var tt = el("td", "n"); tt.appendChild(el("span", "na", "not available yet")); r.appendChild(tt); t.appendChild(r);
    });
    card.appendChild(el("p", "note", "Planned by: " + OBJ[S.obj].name + ". Each level is ranked on its own. You only move when another map is at least 5% better, so the plan doesn't send you back and forth. That 5% is a prototype choice for review."));
    card.appendChild(t);
    var rs = el("div", "routes");
    [["fastest", "Fastest route"], ["profit", "Most profitable route"], ["balanced", "Balanced route"], ["self_sustaining", "Self-funded route"]].forEach(function (x) {
      var c = el("div", "card route"); c.appendChild(el("h3", null, x[1])); var ol = el("ol");
      route(x[0]).forEach(function (s) { var li = el("li"); li.appendChild(el("b", null, s.from + "–" + s.to + " ")); li.appendChild(document.createTextNode(s.name)); if (s.m / s.n < 0) li.appendChild(el("span", "adv-mark", "costs mesos")); ol.appendChild(li); });
      c.appendChild(ol); rs.appendChild(c);
    });
    card.appendChild(rs);
    card.appendChild(el("p", "note", "Job advancements are at level 10 and 30. Once hours per stop are known, the plan will also check that you never run out of potion money on the way."));
    v.appendChild(card);
  }

  // ---------------------------------------------------------------- page
  function render() {
    syncControls(); writeHash();
    var box = $("results"); box.textContent = "";
    var w = $("warn"); w.textContent = "";
    if (R.island === "on_island") {
      var ic = el("section", "card island-card"); ic.appendChild(el("h2", null, "Training on Maple Island"));
      var boat = R.boat ? "The boat to Victoria Island leaves from Southperry (" + R.boat.npc + ", " + fmt(R.boat.fare) + " mesos, from the wiki copy). " : "";
      ic.appendChild(el("p", null, "Only Maple Island maps are ranked here. " + boat + "Leaving is permanent: you can't come back, so finish what you want here first."));
      w.appendChild(ic);
    } else if (S.cls === "Beginner" && S.island === "unknown") {
      w.appendChild(el("div", "okbox", "Maple Island maps are hidden, because you can't go back once you've left. Still on Maple Island? Choose \"Yes, still there\" above."));
    }
    if (JOBNOTE) w.appendChild(el("div", "okbox", JOBNOTE));
    if (R.status === "invalid_input" || R.status === "unsupported_level") { w.appendChild(el("div", "warnbox", R.status === "unsupported_level" ? "Level " + S.lv + " is above Classic World's level cap of " + (MODEL.maxLevel || 100) + ", so there's nothing to rank." : "That character can't exist yet: " + R.invalid.join("; ") + ".")); }
    if (S.preset !== "typical" && (R.model === "stand-in" || S.preset === "custom")) w.appendChild(el("div", "warnbox", R.model === "stand-in" ? "That gear preset isn't defined yet, so these numbers still use typical gear." : "Entering your own stats isn't in this prototype yet, so custom uses typical gear."));
    else if (S.preset !== "typical" && R.character.assumptions) w.appendChild(el("div", "okbox", "Gear: " + R.character.assumptions.join("; ") + "."));
    var list = sorted(R.maps, S.obj);
    if (S.tab === "train") { if (S.concept === "b") renderB(box, list); else renderA(box, list); }
    else renderPlan();
    if (S.tab === "train" && R.access_unconfirmed && R.access_unconfirmed.length) {
      var au = el("details", "sec"); au.appendChild(el("summary", null, "Way in not confirmed, not ranked (" + R.access_unconfirmed.length + ")")); var ai = el("div", "in");
      ai.appendChild(el("p", "note", "These maps would fit your level, but how you get into them isn't in our map data, so they're never recommended. Shown with their numbers so you can judge for yourself."));
      R.access_unconfirmed.slice(0, 10).forEach(function (x) { var pr = el("p", "note"); pr.appendChild(el("b", null, x.name)); pr.appendChild(document.createTextNode(" · " + short(x.exp_hr.sustainable) + " EXP/h" + (x.mesos_hr.net != null ? " · " + short(x.mesos_hr.net) + " net mesos/h" : ""))); ai.appendChild(pr); });
      au.appendChild(ai); box.appendChild(au);
    }
    if (S.tab === "train" && R.not_ranked.length) {
      var nr = el("details", "sec"); nr.appendChild(el("summary", null, "Near your level but not ranked (" + R.not_ranked.length + ")")); var ni = el("div", "in");
      R.not_ranked.slice(0, 25).forEach(function (x) { ni.appendChild(el("p", "note", x.name + ": " + x.reason)); }); nr.appendChild(ni); box.appendChild(nr);
    }
    var f = $("fresh"); f.textContent = "";
    var PLAIN = { "exp_to_next": "hours to the next level", "hours": "hours per stop", "mesos_at_start": "mesos left at each stop", "mesos_hr.net": "profit where meso drops are unknown", "mesos_hr.mp_cost": "MP potion cost for some jobs", "mesos_hr.other_cost": "arrows, stars and travel", "mesos_hr.market": "market sales", "mesos_hr.market_dependent": "market sales", "mesos_hr.market_firm": "market sales", "mesos_hr.meso_drops": "some meso drops", "drops": "some drop chances", "prices": "prices", "exp_hr.observed": "measured EXP from real play" };
    var ET = function (iso) { try { return new Date(iso).toLocaleString("en-US", { timeZone: "America/New_York", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }) + " ET"; } catch (e) { return iso; } };
    var notYet = []; R.unavailable.forEach(function (u) { var w = PLAIN[u.field]; if (w && notYet.indexOf(w) < 0) notYet.push(w); });
    f.appendChild(document.createTextNode("About these numbers. " + (R.model === "stand-in" ? "Model: today's site formulas (stand-in, for comparison). " : "Model: training model " + R.calc_version + ". ") + "Game and map data from " + R.data_as_of.world + ". " + S.world + " prices from " + (R.data_as_of.prices ? ET(R.data_as_of.prices) : "nowhere: prices are missing") + (DATA.snapshot ? " (prototype snapshot " + ET(DATA.snapshot.taken) + ")" : "") + ". ≈ marks an estimate; \"not available\" means we don't have the data, and 0 means exactly zero." + (notYet.length ? " Not worked out yet: " + notYet.join(", ") + "." : "")));
  }
  function go() { fitJob(); R = MODEL.evaluate(character(), { objective: S.obj }); render(); }

  readHash(); fillJobs(); fillBuilds(); wire();
  loadData().then(function (d) {
    DATA = d;
    // thread 04's model by default; #model=standin shows the stand-in (today's production formulas) for comparison
    var useStandIn = S.model === "standin" || !(window.TrainReal && window.TrainModel);
    var maker = useStandIn ? window.TrainStandIn : window.TrainReal;
    // #exp=off runs the model without thread 04's EXP table, as before Cycle 4 (to compare, and to keep that path checked)
    // #stars=off leaves out thread 04's star recharge prices (a claw user's ammunition is then unpriced, as before Cycle 4)
    MODEL = maker.create(Object.assign({}, d, S.exp === "off" ? { expTable: null } : {}, S.stars === "off" ? { starRecharge: {} } : {})); if (!MODEL.world) MODEL.world = d.world;
    $("modelname").textContent = useStandIn ? "today's site formulas" : "new training model " + (MODEL.version || "");
    if (!useStandIn) { var ps = $("preset"); ps.options[1].text = "Low-budget starter"; ps.options[2].text = "Well-equipped"; ps.options[3].text = "Custom (your stats: not in this prototype)"; }
    go();
    document.documentElement.dataset.ready = "1";
  }).catch(function (e) { $("results").appendChild(el("div", "card warnbox", "Couldn't load the prototype's data: " + e.message)); document.documentElement.dataset.ready = "error"; });
  window.__proto = { state: S, result: function () { return R; }, sorted: sorted, go: go, split: function (l, o) { return splitByEvidence(l, o); } };
})();
