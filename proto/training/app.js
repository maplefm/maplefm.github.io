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
    ["world", "preset", "island", "obj", "concept", "tab", "build", "model"].forEach(function (k) { if (q.get(k)) S[k] = q.get(k); });
    if (q.get("target")) S.target = +q.get("target"); if (q.get("open")) S.open = q.get("open");
  }
  function writeHash() {
    var q = new URLSearchParams({ cls: S.cls, lv: S.lv, world: S.world, obj: S.obj, concept: S.concept, tab: S.tab });
    if (S.cls === "Beginner") q.set("island", S.island); if (S.preset !== "typical") q.set("preset", S.preset); if (S.build) q.set("build", S.build); if (S.model) q.set("model", S.model);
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
    if (maps.length && maps.every(function (m) { return m.rank && m.rank[obj] != null; })) return maps.slice().sort(function (a, b) { return a.rank[obj] - b.rank[obj]; });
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
  function fillBuilds() {
    var s = $("build"), types = window.ClassicDmg.buildTypes(S.cls); s.textContent = "";
    types.forEach(function (t) { var b = window.ClassicDmg.BUILDS[t]; s.appendChild(new Option(b ? b.name : t, t)); });
    if (types.indexOf(S.build) < 0) S.build = types[0] || ""; s.value = S.build; s.disabled = types.length < 2;
  }
  function syncControls() {
    $("lv").value = S.lv; $("cls").value = S.cls; $("world").value = S.world; $("preset").value = S.preset; $("target").value = S.target;
    $("island").hidden = S.cls !== "Beginner";
    document.querySelectorAll("[data-island]").forEach(function (b) { b.setAttribute("aria-pressed", String(b.dataset.island === S.island)); });
    document.querySelectorAll("[data-obj]").forEach(function (b) { b.setAttribute("aria-pressed", String(b.dataset.obj === S.obj)); });
    document.querySelectorAll("[data-concept]").forEach(function (b) { b.setAttribute("aria-pressed", String(b.dataset.concept === S.concept)); });
    document.querySelectorAll("[data-tab]").forEach(function (b) { b.setAttribute("aria-pressed", String(b.dataset.tab === S.tab)); });
    $("app").className = "concept-" + S.concept;
    $("v-train").hidden = S.tab !== "train"; $("v-plan").hidden = S.tab !== "plan";
  }
  function wire() {
    $("lv").addEventListener("change", function () { S.lv = Math.max(1, Math.min(200, Math.round(+this.value || 1))); if (S.target <= S.lv) S.target = Math.min(200, S.lv + 10); S.open = ""; S.cmp = []; go(); });
    $("cls").addEventListener("change", function () { S.cls = this.value; S.open = ""; S.cmp = []; fillBuilds(); go(); });
    $("world").addEventListener("change", function () { S.world = this.value; go(); });
    $("preset").addEventListener("change", function () { S.preset = this.value; go(); });
    $("build").addEventListener("change", function () { S.build = this.value; go(); });
    $("exppct").addEventListener("change", function () { S.exppct = Math.max(0, Math.min(99.9, +this.value || 0)); go(); });
    $("target").addEventListener("change", function () { S.target = Math.max(S.lv + 1, Math.min(200, Math.round(+this.value || S.lv + 1))); go(); });
    $("mesos").addEventListener("change", function () { S.mesos = this.value === "" ? null : Math.max(0, +this.value); go(); });
    $("more").addEventListener("click", function () { var a = $("adv"); a.hidden = !a.hidden; this.setAttribute("aria-expanded", String(!a.hidden)); });
    document.querySelectorAll("[data-island]").forEach(function (b) { b.addEventListener("click", function () { S.island = b.dataset.island; S.open = ""; S.cmp = []; go(); }); });
    document.querySelectorAll("[data-obj]").forEach(function (b) { b.addEventListener("click", function () { S.obj = b.dataset.obj; S.open = ""; go(); }); });
    document.querySelectorAll("[data-concept]").forEach(function (b) { b.addEventListener("click", function () { S.concept = b.dataset.concept; go(); }); });
    document.querySelectorAll("[data-tab]").forEach(function (b) { b.addEventListener("click", function () { S.tab = b.dataset.tab; go(); }); });
  }

  // ---------------------------------------------------------------- shared pieces
  function sprite(m) {
    var b = el("span", "sp"), init = (m.name || "?").slice(0, 1);
    if (m.mob_id != null && !window.__PROTO_OFFLINE) { var im = new Image(); im.alt = ""; im.loading = "lazy"; im.src = LIVE_SPRITE + m.mob_id + ".gif"; im.onerror = function () { im.remove(); b.textContent = init; }; b.appendChild(im); } else b.textContent = init;
    return b;
  }
  function mobChips(x) {
    var w = el("div", "mobsrow");
    x.mobs.forEach(function (m) {
      var c = el("span", "mob"); c.appendChild(sprite(m));
      var t = el("span"); t.appendChild(el("b", null, m.name + " ×" + m.count));
      t.appendChild(el("small", null, ("Lv " + m.lv + " · " + (m.hits ? m.hits + (m.hits === 1 ? " hit" : " hits") : m.hits === null && m.ok !== false ? "" : "can't kill") + (m.hit_chance != null && m.hit_chance < 0.995 ? " · " + pct(m.hit_chance) + " land" : "") + (m.counted ? "" : " · in the way")).replace(/ · $/, "").replace(/ ·  · /, " · ")));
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
  function spawnPlot(x) {
    var m = MODEL.world.maps[x.name]; if (!m || !m.mobpos || !m.mobpos.length || !m.w || !m.h || !m.mm) return null;
    // mobpos holds spawn points in the map's own coordinates; mm = [centerX, centerY, mag, w, h] from the game files
    var cx = m.mm[0], cy = m.mm[1], ns = "http://www.w3.org/2000/svg", svg = document.createElementNS(ns, "svg");
    svg.setAttribute("viewBox", "0 0 " + m.w + " " + m.h); svg.setAttribute("role", "img"); svg.setAttribute("aria-label", m.mobpos.length + " spawn points on " + x.name + ", drawn to scale from the game files");
    var ids = {}; x.mobs.forEach(function (mb, i) { ids[mb.mob_id] = i; });
    var cols = ["#6d3fd1", "#e0a91c", "#1d7a5a", "#c2410c", "#2563eb"];
    m.mobpos.forEach(function (p) { var c = document.createElementNS(ns, "circle"); c.setAttribute("cx", p[1] + cx); c.setAttribute("cy", p[2] + cy); c.setAttribute("r", Math.max(m.w, m.h) / 90); c.setAttribute("fill", cols[(ids[p[0]] || 0) % cols.length]); c.setAttribute("opacity", ".8"); svg.appendChild(c); });
    var w = el("div", "spawn"); w.appendChild(svg); w.appendChild(el("p", "note", "Spawn points from the game files, to scale. This is not the map art: minimaps need maplestory.io, which this prototype can't reach."));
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
    var src = el("p", "note", "Sources: " + x.provenance.join(" · ") + ". Model " + R.calc_version + " (stand-in for thread 04's model).");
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
    w.appendChild(el("p", "note", "Sources: " + x.provenance.join(" · ") + " (ids in tools/training/provenance.json). Model " + R.calc_version + ", thread 04."));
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
  function renderA(box, list) {
    if (!list.length) { box.appendChild(el("div", "card note", "No map near level " + S.lv + " passes the hit and kill bar for this build.")); return; }
    var top = list[0];
    var hero = el("section", "card hero"); hero.setAttribute("aria-labelledby", "best-h");
    var l = hero;
    l.appendChild(el("div", "kick", "Best for you · " + OBJ[S.obj].name));
    var h2 = el("h2", null, top.name); h2.id = "best-h"; l.appendChild(h2);
    var sub = el("div", "note"); sub.appendChild(document.createTextNode(top.region + (top.near_town ? " · near " + top.near_town : "") + " ")); sub.appendChild(confChip(top)); var ac = accessChip(top); if (ac) { sub.appendChild(document.createTextNode(" ")); sub.appendChild(ac); } l.appendChild(sub);
    var k = el("div", "kpis");
    var need = MODEL.expToNext ? MODEL.expToNext(S.lv) : null, hrs = need != null && top.exp_hr.sustainable ? need * (1 - S.exppct / 100) / top.exp_hr.sustainable : null;
    [["EXP an hour", top.exp_hr.sustainable, ""], ["Net mesos an hour", top.mesos_hr.net, " meso"], ["HP potions an hour", top.pots_hr, ""], ["Time to next level", hrs, ""]].forEach(function (x, i) {
      var c = el("div", "kpi"); c.appendChild(el("small", null, x[0])); var n = el("div", "num" + (i === 1 ? " meso" : "")); if (x[1] == null) { n.className = "na"; n.textContent = i === 3 ? "needs EXP table" : i === 1 && top.mesos_hr.income_coverage != null ? "not enough data" : "not available"; if (i === 1 && top.mesos_hr.income_coverage != null) n.title = "Measured meso drops cover " + pct(top.mesos_hr.income_coverage) + " of kills here, under the half needed to state a net"; } else n.textContent = i === 2 ? x[1].toFixed(0) + " " + potName(top, Math.round(x[1])) : i === 3 ? (x[1] < 1 ? Math.round(x[1] * 60) + " min" : x[1].toFixed(1) + " h") : short(x[1]); if (x[1] < 0) n.classList.add("neg"); c.appendChild(n); k.appendChild(c);
    });
    hero.appendChild(k);
    l.appendChild(el("p", "why", objLine(S.obj) + (top.why ? " " + top.why + "." : "")));
    var alt = whyRank(list, top, S.obj); if (alt) l.appendChild(el("p", "alt", alt));
    l.appendChild(mobChips(top));
    var hw = el("button", "showmore", S.open === top.name ? "Hide the details" : "How this is worked out"); hw.type = "button"; hw.style.margin = "10px 0 0"; hw.setAttribute("aria-expanded", String(S.open === top.name));
    hw.addEventListener("click", function () { S.open = S.open === top.name ? "" : top.name; render(); var r = document.querySelector('.row[data-map="' + CSS.escape(top.name) + '"]'); if (r && S.open) r.scrollIntoView({ block: "start" }); });
    l.appendChild(hw);
    box.appendChild(hero);

    var lc = el("section", "card list"); lc.setAttribute("aria-label", "Ranked maps");
    var lh = el("div", "lh"); lh.appendChild(el("h3", null, list.length + " maps you can train on, ranked")); lh.appendChild(el("span", "note", "Tick two or three to compare")); lc.appendChild(lh);
    var mxE = Math.max.apply(null, list.map(function (x) { return x.exp_hr.sustainable; })) || 1, mxN = Math.max.apply(null, list.map(function (x) { return x.mesos_hr.net || 0; })) || 1;
    var show = S.showAll ? list : list.slice(0, 10);
    show.forEach(function (x, i) {
      var r = el("div", "row" + (S.open === x.name ? " open" : "")); r.dataset.map = x.name;
      r.appendChild(el("span", "rk", String(i + 1)));
      var nm = el("div", "nm"), b = el("button", null, x.name); b.type = "button"; b.setAttribute("aria-expanded", String(S.open === x.name));
      b.addEventListener("click", function () { S.open = S.open === x.name ? "" : x.name; render(); });
      nm.appendChild(b); nm.appendChild(el("small", null, (x.near_town || x.region) + (x.pareto ? " · best trade-off" : "") + (x.eligibility.status !== "accessible" ? " · has requirements" : ""))); r.appendChild(nm);
      var e = el("div", "v e"); e.appendChild(el("small", null, "EXP/h")); e.appendChild(el("b", null, short(x.exp_hr.sustainable))); var be = el("div", "barx"), bi = el("i"); bi.style.width = Math.round(x.exp_hr.sustainable / mxE * 100) + "%"; be.appendChild(bi); e.appendChild(be); r.appendChild(e);
      var m = el("div", "v m"); m.appendChild(el("small", null, "Net mesos/h")); var mb = el("b", "meso"); mb.appendChild(val(x.mesos_hr.net)); m.appendChild(mb); var bm = el("div", "barx"), bmi = el("i"); bmi.style.width = Math.max(0, Math.round((x.mesos_hr.net || 0) / mxN * 100)) + "%"; bm.appendChild(bmi); m.appendChild(bm); r.appendChild(m);
      var p = el("div", "v p"); p.appendChild(el("small", null, (R.model !== "stand-in" ? "HP pots" : R.potion.hp ? R.potion.hp.name + "s" : "Potions") + "/h")); p.appendChild(el("b", null, x.pots_hr != null ? x.pots_hr.toFixed(0) : "?")); r.appendChild(p);
      var cl = el("label", "cmp"), cb = el("input"); cb.type = "checkbox"; cb.checked = S.cmp.indexOf(x.name) >= 0; cb.setAttribute("aria-label", "Compare " + x.name);
      cb.addEventListener("change", function () { var j = S.cmp.indexOf(x.name); if (cb.checked && j < 0) { S.cmp.push(x.name); if (S.cmp.length > 3) S.cmp.shift(); } else if (!cb.checked && j >= 0) S.cmp.splice(j, 1); render(); });
      cl.appendChild(cb); cl.appendChild(document.createTextNode("Compare")); r.appendChild(cl);
      lc.appendChild(r);
      if (S.open === x.name) lc.appendChild(detail(x));
    });
    if (list.length > 10) { var sm = el("button", "showmore", S.showAll ? "Show the top 10" : "Show all " + list.length); sm.type = "button"; sm.addEventListener("click", function () { S.showAll = !S.showAll; render(); }); lc.appendChild(sm); }
    box.appendChild(lc);
    var cv = compareView(list); if (cv) box.appendChild(cv);
    var tr = el("details", "sec"); tr.appendChild(el("summary", null, "EXP against mesos: the trade-offs")); var ti = el("div", "in"); ti.appendChild(tradeoffChart(list, function (x) { S.open = x.name; render(); var r = document.querySelector('.row[data-map="' + CSS.escape(x.name) + '"]'); if (r) r.scrollIntoView({ block: "center" }); })); tr.appendChild(ti); box.appendChild(tr);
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
    var card = el("section", "card plan"), ch = Object.assign(character(), { path: jobPath(S.cls) });
    // a character below its job's level plans from the job it has now: the path advances it on the way
    card.appendChild(el("h2", null, "Level " + S.lv + " to " + S.target + " · " + S.cls));
    var to = MODEL.expToNext ? MODEL.expToNext(S.lv) : null;
    if (to == null) card.appendChild(el("div", "warnbox", "Time at each stop, total time and mesos at the end need the EXP needed per level. No approved source for that table is in the repository yet, so this plan shows where to train and what each stop earns an hour, not how long it takes."));
    var main = MODEL.plan(ch, S.target, S.obj), t = el("table", "seg-t"), h = el("tr");
    ["Levels", "Train at", "Job", "EXP/h", "Net mesos/h", "Time here"].forEach(function (s) { h.appendChild(el("th", null, s)); }); t.appendChild(h);
    main.steps.forEach(function (s) {
      var r = el("tr"); r.appendChild(el("td", null, s.from + "–" + s.to)); r.appendChild(el("td", null, s.map_key || "(no map passes)")); r.appendChild(el("td", null, s.job));
      r.appendChild(el("td", "n", s.exp_hr != null ? short(s.exp_hr) : "–")); var m = el("td", "n meso"); m.appendChild(val(s.net_mesos_hr)); r.appendChild(m);
      var tt = el("td", "n"); if (s.hours != null) tt.textContent = s.hours < 1 ? Math.round(s.hours * 60) + " min" : s.hours.toFixed(1) + " h"; else tt.appendChild(el("span", "na", "needs EXP table")); r.appendChild(tt);
      t.appendChild(r);
      if (s.chosen_for && s.chosen_for !== S.obj) { var n = el("tr"); var c = el("td", "note", "Chosen for " + s.chosen_for.replace(/_/g, " ") + "."); c.colSpan = 6; n.appendChild(c); t.appendChild(n); }
    });
    card.appendChild(el("p", "note", "Planned by thread 04's model for: " + OBJ[S.obj].name + (ch.path.length ? ". Job path: " + ["Beginner"].concat(ch.path).join(" → ") + " (1st job at 10, 2nd at 30, Nexon)" : S.cls === "Beginner" ? ". The plan keeps you a Beginner: pick the job you'll take to plan past level 10" : "") + (S.mesos == null ? ". Enter your mesos under More to check you can afford each stop." : ".")));
    card.appendChild(t);
    (main.warnings || []).forEach(function (w) { card.appendChild(el("p", "note", w)); });
    var rs = el("div", "routes");
    [["fastest", "Fastest route"], ["profit", "Most profitable route"], ["balanced", "Balanced route"], ["self_sustaining", "Self-funded route"]].forEach(function (x) {
      var c = el("div", "card route"); c.appendChild(el("h3", null, x[1])); var ol = el("ol");
      MODEL.plan(ch, S.target, x[0]).steps.forEach(function (s) { var li = el("li"); li.appendChild(el("b", null, s.from + "–" + s.to + " ")); li.appendChild(document.createTextNode(s.map_key || "(no map passes)")); if (s.net_mesos_hr != null && s.net_mesos_hr < 0) li.appendChild(el("span", "adv-mark", "costs mesos")); if (s.funded === false) li.appendChild(el("span", "adv-mark", "can't afford yet")); ol.appendChild(li); });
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
    if (to == null) card.appendChild(el("div", "warnbox", "Time at each stop, total time and mesos at the end need the EXP needed per level. No approved source for that table is in the repository yet (thread 04 is adding one), so this plan shows where to train and what each stop earns an hour, not how long it takes."));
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
      var tt = el("td", "n"); tt.appendChild(el("span", "na", "needs EXP table")); r.appendChild(tt); t.appendChild(r);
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
    card.appendChild(el("p", "note", "Job advancement levels and requirements aren't marked yet: they need a sourced table from thread 04. Whether a slower early route avoids running out of potion money can only be answered once time per stop is known."));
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
    f.appendChild(document.createTextNode((R.model === "stand-in" ? "Model: stand-in (production's formulas). " : "Model: thread 04's " + R.calc_version + ". ") + "Data: game and map data built " + R.data_as_of.world + (R.data_as_of.wiki_down_since ? " (wiki down since " + R.data_as_of.wiki_down_since + ")" : "") + ". " + S.world + " prices " + (R.data_as_of.prices ? R.data_as_of.prices.slice(0, 16).replace("T", " ") + " UTC" : "missing") + ". Snapshot taken " + (DATA.snapshot ? DATA.snapshot.taken.slice(0, 16).replace("T", " ") + " UTC" : "?") + ". Not computed yet: " + R.unavailable.map(function (u) { return u.field; }).join(", ") + "."));
  }
  function go() { R = MODEL.evaluate(character()); render(); }

  readHash(); fillJobs(); fillBuilds(); wire();
  loadData().then(function (d) {
    DATA = d;
    // thread 04's model by default; #model=standin shows the stand-in (today's production formulas) for comparison
    var useStandIn = S.model === "standin" || !(window.TrainReal && window.TrainModel);
    var maker = useStandIn ? window.TrainStandIn : window.TrainReal;
    MODEL = maker.create(d); if (!MODEL.world) MODEL.world = d.world;
    $("modelname").textContent = useStandIn ? "a stand-in model (today's engine, labelled)" : "thread 04's training model (" + (MODEL.version || "") + ")";
    if (!useStandIn) { var ps = $("preset"); ps.options[1].text = "Low-budget starter"; ps.options[2].text = "Well-equipped"; ps.options[3].text = "Custom (your stats: not in this prototype)"; }
    go();
    document.documentElement.dataset.ready = "1";
  }).catch(function (e) { $("results").appendChild(el("div", "card warnbox", "Couldn't load the prototype's data: " + e.message)); document.documentElement.dataset.ready = "error"; });
  window.__proto = { state: S, result: function () { return R; }, sorted: sorted, go: go };
})();
