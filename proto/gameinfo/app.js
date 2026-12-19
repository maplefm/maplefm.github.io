/* Game database prototype: one search across every kind of record, one page per record, every link both ways,
   and every fact with its source and how sure we are. Reads records only through GI (adapter.js). */
(function () {
  "use strict";
  var $ = function (s, el) { return (el || document).querySelector(s); };
  var esc = function (s) { return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]; }); };
  var num = function (n) { return typeof n === "number" ? n.toLocaleString("en-US", { maximumFractionDigits: 2 }) : esc(n); };
  var ORDER = ["monster", "item", "map", "quest", "npc", "skill", "class", "recipe", "region", "patch"];
  var WEAPON = { 30: "1H sword", 31: "1H axe", 32: "1H blunt", 33: "dagger", 37: "wand", 38: "staff", 40: "2H sword", 41: "2H axe", 42: "2H blunt", 43: "spear", 44: "polearm", 45: "bow", 46: "crossbow", 47: "claw" };

  // ---- what each fact is called on the page
  var LABEL = {
    lv: "Level", hp: "HP", exp: "EXP", atk: "Attack", matk: "Magic attack", acc: "Accuracy", eva: "Avoidability", wdef: "Defense",
    mdef: "Magic defense", kb: "Knockback damage", weak: "Weak to", resist: "Resists", elem: "Element code", undead: "Undead", boss: "Boss",
    meso_drop: "Mesos a kill", exp_per_1000_hp: "EXP per 1,000 HP",
    category: "Category", req_level: "Required level", req_jobs: "Classes", cash: "Cash Shop item", npc_sell_price: "NPC buys it for",
    base_stats: "Base stats", weapon_stats: "Weapon stats", description: "Description", recovery: "Restores", game_id: "Item id",
    price_windia: "Market price, Windia", price_zenith: "Market price, Zenith",
    map_type: "Type", town: "Town", mob_rate: "Spawn rate", size_px: "Size (pixels)", minimap: "Minimap in game files", recommended_level: "Suggested level", monster_levels: "Monster levels",
    jobs: "Jobs", repeatable: "Repeatable", reward_exp: "EXP reward", reward_meso: "Meso reward", reward_fame: "Fame reward", chain: "Quest chain",
    max_level: "Max level", weapon_types: "Weapons", update_status: "Latest update",
    date: "Date", notes: "Nexon's notes", summary: "What it was", in_game_files: "In the game files"
  };
  var LVL = { "lv.d": "Damage %", "lv.mp": "MP cost", "lv.time": "Duration (s)", "lv.cd_s": "Cooldown (s)", "lv.cd": "Cooldown", "lv.m": "Magic attack", "lv.h": "Hits", "lv.b": "Monsters hit",
    "lv.acc": "Accuracy +", "lv.eva": "Avoidability +", "lv.pad": "Weapon attack +", "lv.mad": "Magic attack +", "lv.cr": "Critical rate %", "lv.ms": "Mastery %", "lv.dot": "Damage over time",
    "lv.p": "Game value p", "lv.t": "Game value t", "lv.x": "Game value x", "lv.y": "Game value y" };
  var KEY = { monster: ["lv", "hp", "exp", "meso_drop", "weak", "exp_per_1000_hp"], item: ["category", "req_level", "req_jobs", "npc_sell_price", "price_windia", "price_zenith"],
    map: ["monster_levels", "map_type", "mob_rate", "recommended_level"], quest: ["req_level", "reward_exp", "reward_meso", "repeatable"], skill: ["max_level", "weapon_types"],
    patch: ["date", "in_game_files"] };

  // ---- the links each kind of page shows, both directions. [relation, "out" or "in", heading, column for the link's details]
  var SECT = {
    monster: [["spawns_on", "out", "Found on", "count"], ["drops", "out", "Drops", "rate"], ["quest_requires_kill", "in", "Quests that hunt it", "qty"]],
    item: [["drops", "in", "Dropped by", "rate"], ["sells", "in", "Sold by", "price"], ["quest_requires_item", "in", "Quests that need it", "qty"], ["quest_rewards", "in", "Quest rewards", "qty"],
      ["recipe_makes", "in", "Made by", ""], ["recipe_uses", "in", "Used in recipes", "qty"]],
    map: [["in_region", "out", "Region", ""], ["spawns_on", "in", "Monsters", "count"], ["npc_on", "in", "NPCs", "role"], ["shop_on", "in", "Shops", ""], ["sells", "out", "Sold here", "price"],
      ["portal", "out", "Leads to", "kind"], ["portal", "in", "Reached from", "kind"], ["transport", "out", "Travel from here", "fare"], ["transport", "in", "Travel to here", "fare"]],
    quest: [["quest_starts_at", "out", "Starts with", "area"], ["quest_prerequisite", "out", "Do these first", ""], ["quest_prerequisite", "in", "Unlocks", ""],
      ["quest_requires_item", "out", "Bring", "qty"], ["quest_requires_kill", "out", "Hunt", "qty"], ["quest_rewards", "out", "Rewards", "qty"], ["advancement_quest", "in", "Job advancement for", ""]],
    npc: [["npc_on", "out", "Where to find", "role"], ["shop_on", "out", "Runs a shop in", ""], ["sells", "out", "Sells", "price"], ["quest_starts_at", "in", "Gives quests", ""]],
    recipe: [["recipe_makes", "out", "Makes", ""], ["recipe_uses", "out", "Ingredients", "qty"]],
    region: [["in_region", "in", "Maps", ""]],
    "class": [["advances_to", "in", "Comes from", "min_level"], ["advances_to", "out", "Advances to", "min_level"], ["advancement_quest", "out", "Job advancement quest", ""], ["teaches", "out", "Skills", ""]],
    skill: [["teaches", "in", "Class", ""]],
    patch: [["changed", "out", "What it changed", "attr"], ["added", "out", "What it added", ""]]
  };
  // every kind of record lists the updates that changed or added it
  Object.keys(SECT).forEach(function (t) { if (t !== "patch") SECT[t].push(["changed", "in", "Changed by updates", "attr"], ["added", "in", "Added in", ""]); });
  // what a change to one record reaches one step away (the dependency view on a patch page)
  var REACH = { monster: [["spawns_on", "out", "map"], ["quest_requires_kill", "in", "quest"], ["drops", "out", "item"]], map: [["portal", "in", "map"], ["spawns_on", "in", "monster"], ["npc_on", "in", "npc"]],
    skill: [["teaches", "in", "class"]], item: [["quest_requires_item", "in", "quest"], ["recipe_uses", "in", "recipe"], ["sells", "in", "npc"]] };

  function href(k) { var i = k.indexOf(":"); return "#/" + k.slice(0, i) + "/" + k.slice(i + 1); }
  function name(k) { var e = GI.get(k); return e ? e.n : k; }
  function a(k) { return '<a href="' + href(k) + '">' + esc(name(k)) + "</a>"; }
  // a fact the database marks for review: newer evidence is being checked, so the value is shown but not as settled
  function rv(f) { return f && f.flags && f.flags.indexOf("review") >= 0 ? ' <span class="c c-review" title="Newer evidence about this value is being checked">being rechecked</span>' : ""; }
  function tag(conf) { var c = GI.CONF[conf]; if (!c || !c.mark) return ""; return ' <span class="c c-' + conf + '" title="' + esc(c.tip) + '">' + esc(c.say) + "</span>"; }

  // ---- values, written for players. Unknown is never 0.
  function val(key, f) {
    var v = f.v;
    if (f.conf === "CONFLICTING" && Array.isArray(v)) return v.map(function (x) { return val(key, { v: x, conf: "" }); }).join(" <i>or</i> ");
    if (v === null || v === undefined) return '<span class="unk">Unknown</span>';
    if (key === "meso_drop") { var o = Array.isArray(v) ? { min: v[0], max: v[1], chance_pct: v[2] } : v; return num(o.min) + "–" + num(o.max) + (o.chance_pct != null ? " <small>(" + num(o.chance_pct) + "% of kills)</small>" : " <small>(how often unknown)</small>"); }
    if (key === "monster_levels" || key === "recommended_level") return Array.isArray(v) ? (v[0] === v[1] ? num(v[0]) : num(v[0]) + "–" + num(v[1])) : num(v);
    if (key === "category") return esc(cat(v));
    if (key === "mob_rate") return "×" + num(v);
    if (key === "req_level" && v === 0) return "None";
    if (key === "size_px") return num(v[0]) + " × " + num(v[1]);
    if (key === "recovery") return [v.hp ? num(v.hp) + (v.pct ? "% HP" : " HP") : "", v.mp ? num(v.mp) + (v.pct ? "% MP" : " MP") : ""].filter(Boolean).join(", ") || "—";
    if (key === "req_jobs") return v.map(function (j) { return j === "any" ? "Any" : esc(j[0].toUpperCase() + j.slice(1)); }).join(", ");
    if (key === "jobs") return v.length === 1 && v[0] === 0 ? "Any" : v.map(function (j) { var c = GI.get(jobKey(j)); return c ? c.n : "job " + j; }).join(", ");
    if (key === "weapon_types") return v.map(function (w) { return WEAPON[w] || "type " + w; }).join(", ");
    if (key === "notes" && /^https:\/\//.test(v)) return '<a href="' + esc(v) + '" rel="noopener" target="_blank">Read the notes</a>';
    if (key.indexOf("price_") === 0 || key === "npc_sell_price" || key === "reward_meso") return '<span class="gold">' + num(v) + "</span> <small>mesos</small>";
    if (typeof v === "boolean") return v ? "Yes" : "No";
    if (v === "" && (key === "weak" || key === "resist")) return "Nothing";
    if (Array.isArray(v)) return v.map(num).join(", ");
    if (typeof v === "object") return Object.keys(v).map(function (k) { return esc(k) + " " + num(v[k]); }).join(" · ");
    return num(v);
  }
  var JOBK = null;
  function jobKey(id) { if (!JOBK) { JOBK = {}; GI.all("class").forEach(function (r) { var e = GI.get(r.k); JOBK[e.gid] = r.k; }); } return JOBK[id]; }
  function detail(col, l) {
    var p = l.a || {};
    if (col === "rate") return '<span class="dk">' + esc(dropKind(l)) + "</span> " + rateText(p) + tag(l.conf);
    if (col === "count") return p.count != null ? "×" + num(p.count) : "";
    if (col === "qty") return p.qty != null ? "×" + num(p.qty) : "";
    if (col === "price") return p.price != null ? '<span class="gold">' + num(p.price) + "</span>" : "";
    if (col === "fare") return (p.mode ? esc(p.mode) + " " : "") + (p.fare != null ? '<span class="gold">' + num(p.fare) + "</span>" : "");
    if (col === "min_level") return p.min_level != null ? "Lv " + num(p.min_level) + tag(l.conf) : "";
    if (col === "attr") return esc(LVL[p.attr] || LABEL[p.attr] || p.attr || "");
    if (col && p[col] != null) return esc(p[col]);
    return tag(l.conf);
  }
  // what kind of drop claim this is (owner's Cycle 4 section 9): a drop that is in the game's data, one players measured,
  // or one players reported with no rate. Every drop is shown; its kind and confidence say how far to trust it.
  // Thread 06's Cycle 4 export says it directly (drop_status, rate_status); older exports are read from the confidence.
  function dropKind(l) { var d = l.a.drop_status; if (d) return d === "confirmed" ? "Confirmed drop" : d === "observed" ? "Measured drop" : "Reported drop";
    return l.conf === "VERIFIED" || l.conf === "CORROBORATED" ? "Confirmed drop" : l.conf === "OBSERVED" ? "Measured drop" : "Reported drop"; }
  function rateText(p) { if (p.rate_pct == null || p.rate_status === "unknown") return '<span class="unk">rate unknown</span>'; return (p.rate_status === "estimated" ? "≈" : "") + num(p.rate_pct) + "%"; }

  // ---- search box
  var TYPE = "", sel = -1, hits = [];
  function chips() {
    var html = '<button type="button" data-t="" aria-pressed="true">All</button>';
    ORDER.forEach(function (t) { html += '<button type="button" data-t="' + t + '" aria-pressed="false">' + GI.TYPES[t].many + "</button>"; });
    $("#chips").innerHTML = html;
    $("#chips").addEventListener("click", function (ev) { var b = ev.target.closest("button"); if (!b) return; TYPE = b.dataset.t;
      [].forEach.call($("#chips").children, function (x) { x.setAttribute("aria-pressed", String(x === b)); }); drop(); $("#q").focus(); });
  }
  function cat(c) { if (!c) return ""; var p = String(c).split(":"); return p.length > 1 ? p[1] + " (" + p[0] + ")" : c; }
  var DUP = null;
  function dupName(r) { if (!DUP) { DUP = {}; GI.keys().forEach(function (k) { var e = GI.get(k), x = e.t + "|" + e.n; DUP[x] = (DUP[x] || 0) + 1; }); } return DUP[r.t + "|" + r.n] > 1; }
  function preview(r) {
    var e = GI.get(r.k), f = function (k) { var x = GI.fact(e, k); return x && x.v != null ? x.v : null; };
    if (r.t === "monster") return "Lv " + num(f("lv")) + " · " + num(f("hp")) + " HP · " + num(f("exp")) + " EXP";
    if (r.t === "item") return cat(f("category")) + (f("req_level") ? " · Lv " + f("req_level") : "") + (f("cash") ? " · Cash Shop" : "") + (dupName(r) ? " · id " + (GI.get(r.k).gid != null ? GI.get(r.k).gid : "not published") : "");
    if (r.t === "map") { var rg = GI.out(r.k, "in_region")[0]; return rg ? name(rg.to) : ""; }
    if (r.t === "quest") { var st = GI.out(r.k, "quest_starts_at")[0]; return "Lv " + num(f("req_level")) + (st ? " · " + name(st.to) : ""); }
    if (r.t === "npc") { var on = GI.out(r.k, "npc_on")[0]; return on ? name(on.to) : ""; }
    if (r.t === "skill") { var c = GI.inc(r.k, "teaches")[0]; return c ? name(c.from) : ""; }
    if (r.t === "patch") return f("date") || "";
    return "";
  }
  function drop() {
    var q = $("#q").value, box = $("#sres");
    hits = GI.search(q, TYPE, 30); sel = -1;
    if (!q.trim()) { box.hidden = true; $("#q").setAttribute("aria-expanded", "false"); return; }
    var html = "", last = "";
    if (!hits.length) html = '<p class="none">Nothing matches “' + esc(q) + '”' + (TYPE ? " in " + GI.TYPES[TYPE].many.toLowerCase() : "") + ". Try fewer letters, or another kind.</p>";
    var grouped = hits.slice().sort(function (x, y) { return ORDER.indexOf(x.t) - ORDER.indexOf(y.t); });
    // keep the best match first, then group the rest by kind
    if (hits.length) grouped = [hits[0]].concat(grouped.filter(function (h) { return h !== hits[0]; }));
    hits = grouped;
    hits.forEach(function (r, i) {
      var g = i === 0 ? "Best match" : GI.TYPES[r.t].many;
      if (g !== last) { html += '<div class="grp" role="presentation">' + esc(g) + "</div>"; last = g; }
      html += '<a role="option" id="opt' + i + '" href="' + href(r.k) + '" aria-selected="false"><b>' + esc(r.n) + '</b> <small>' + esc(GI.TYPES[r.t].one) + (preview(r) ? " · " + esc(preview(r)) : "") + "</small></a>";
    });
    box.innerHTML = html; box.hidden = false; $("#q").setAttribute("aria-expanded", "true");
  }
  function move(d) { var opts = $("#sres").querySelectorAll("[role=option]"); if (!opts.length) return; sel = (sel + d + opts.length) % opts.length;
    [].forEach.call(opts, function (o, i) { o.setAttribute("aria-selected", String(i === sel)); }); opts[sel].scrollIntoView({ block: "nearest" }); $("#q").setAttribute("aria-activedescendant", "opt" + sel); }
  function closeDrop() { $("#sres").hidden = true; $("#q").setAttribute("aria-expanded", "false"); $("#q").removeAttribute("aria-activedescendant"); }

  // ---- pages
  function trustLine(e) {
    var c = {}, n = 0; GI.facts(e).forEach(function (f) { c[f.conf] = (c[f.conf] || 0) + 1; n++; });
    if (!n) return '<div class="trust">No facts recorded for this yet beyond its name and links.</div>';
    var bar = GI.CLASSES.map(function (k) { return c[k] ? '<i class="b-' + k + '" style="width:' + (c[k] / n * 100) + '%" title="' + esc(GI.CONF[k].say + ": " + c[k]) + '"></i>' : ""; }).join("");
    var words = GI.CLASSES.filter(function (k) { return c[k]; }).map(function (k) { return c[k] + " " + GI.CONF[k].say.toLowerCase(); }).join(", ");
    return '<div class="trust"><span class="bar" role="img" aria-label="' + esc(n + " facts: " + words) + '">' + bar + "</span><span>" + n + " facts: " + esc(words) + '. <button type="button" class="linkish" data-jump="all-facts">See every source</button></span></div>';
  }
  function keyTiles(e) {
    var ks = (KEY[e.t] || []).filter(function (k) { return e.f[k]; });
    if (!ks.length) return "";
    return '<dl class="keys">' + ks.map(function (k) { var f = GI.fact(e, k); return '<div class="key"><dt>' + esc(LABEL[k] || k) + "</dt><dd>" + val(k, f) + tag(f.conf) + rv(f) + "</dd>" + (f.note && (f.conf !== "VERIFIED" || k === "in_game_files") ? '<dd class="knote">' + esc(f.note) + "</dd>" : "") + "</div>"; }).join("") + "</dl>";
  }
  function section(e, s, open) {
    var ls = s[1] === "out" ? GI.out(e.k, s[0]) : GI.inc(e.k, s[0]);
    if (!ls.length) return "";
    var ok = ls;
    var rows = ok.map(function (l) { var other = s[1] === "out" ? l.to : l.from; return [other, l]; });
    if (s[3] === "rate") rows.sort(function (x, y) { return ((y[1].a.rate_pct == null) - (x[1].a.rate_pct == null)) || (y[1].a.rate_pct || 0) - (x[1].a.rate_pct || 0); });
    else rows.sort(function (x, y) { return name(x[0]) < name(y[0]) ? -1 : 1; });
    var cap = 40, more = rows.length > cap;
    var body = rows.length ? '<table class="resp"><tbody>' + rows.map(function (r, i) {
      var other = GI.get(r[0]);
      var hint = other && (other.t === "skill" || dupName({ t: other.t, n: other.n })) ? preview({ k: r[0], t: other.t, n: other.n }) : "";
      return "<tr" + (i >= cap ? ' class="xtra" hidden' : "") + "><td>" + a(r[0]) + ' <small class="kind-s">' + esc(other ? GI.TYPES[other.t].one : "") + (hint ? " · " + esc(hint) : "") + '</small></td><td class="n">' + detail(s[3], r[1]) + "</td></tr>"; }).join("") + "</tbody></table>" : "";
    if (more) body += '<button type="button" class="more" data-more>Show all ' + rows.length + "</button>";
    if (s[3] === "rate") { var nr = ok.filter(function (l) { return l.a.rate_pct == null || l.a.rate_status === "unknown"; }).length;
      if (nr) body = '<p class="note">' + (nr === ok.length ? (nr === 1 ? "This drop has" : "None of these " + nr + " drops have") + " a measured rate: " + (nr === 1 ? "it is" : "they are") + " known to drop, but nobody has published how often" : (ok.length - nr) + " of " + ok.length + " drops have a measured rate. The other " + (nr === 1 ? "one is" : nr + " are") + " known to drop, but nobody has published how often") + ", so money estimates count " + (nr === 1 ? "it" : "them") + " as nothing.</p>" + body; }
    var id = "s-" + s[0] + "-" + s[1];
    return '<details class="sec" id="' + id + '"' + (open ? " open" : "") + '><summary><span>' + esc(s[2]) + '</span><span class="n">' + ok.length + "</span></summary><div class=\"body\">" + body + "</div></details>";
  }
  function levelTable(e) {
    var ks = Object.keys(e.f).filter(function (k) { return k.indexOf("lv.") === 0; });
    var arr = ks.filter(function (k) { return Array.isArray(e.f[k][0]); }), flat = ks.filter(function (k) { return !Array.isArray(e.f[k][0]); });
    var max = arr.reduce(function (m, k) { return Math.max(m, e.f[k][0].length); }, 0);
    var html = "";
    if (flat.length) html += '<table class="facts"><tbody>' + flat.map(function (k) { var f = GI.fact(e, k); return "<tr><td>" + esc(LVL[k] || k) + "</td><td>" + val(k, f) + tag(f.conf) + rv(f) + "</td></tr>"; }).join("") + "</tbody></table>";
    if (arr.length) {
      html += '<div class="lvtable" tabindex="0" role="region" aria-label="Values for each skill level"><table><thead><tr><th>Skill level</th>' + arr.map(function (k) { var f = GI.fact(e, k); return '<th class="n">' + esc(LVL[k] || k) + tag(f.conf) + rv(f) + "</th>"; }).join("") + "</tr></thead><tbody>";
      for (var i = 0; i < max; i++) html += "<tr><td>" + (i + 1) + "</td>" + arr.map(function (k) { var v = e.f[k][0][i]; return '<td class="n">' + (v == null ? "—" : num(v)) + "</td>"; }).join("") + "</tr>";
      html += "</tbody></table></div>";
    }
    return html ? '<details class="sec" open><summary><span>Per level</span></summary><div class="body">' + html + "</div></details>" : "";
  }
  function history(e) {
    if (!e.h || !e.h.length) return "";
    return '<details class="sec" open><summary><span>Update history</span><span class="n">' + e.h.length + '</span></summary><div class="body"><ul class="hist">' + e.h.map(function (h) {
      var show = function (v) { return Array.isArray(v) ? (v.length > 4 ? num(v[0]) + "…" + num(v[v.length - 1]) + " <small>(" + v.length + " levels)</small>" : v.map(num).join(", ")) : num(v); };
      return "<li>" + a(h[3]) + ": " + esc(LVL[h[0]] || LABEL[h[0]] || h[0]) + " " + show(h[1]) + " → <b>" + show(h[2]) + "</b></li>"; }).join("") + "</ul></div></details>";
  }
  function reach(e) {
    if (e.t !== "patch") return "";
    var touched = GI.out(e.k).map(function (l) { return l.to; }), seen = {}, by = {};
    touched.forEach(function (k) { var t = GI.get(k); (REACH[t.t] || []).forEach(function (r) {
      (r[1] === "out" ? GI.out(k, r[0]).map(function (l) { return l.to; }) : GI.inc(k, r[0]).map(function (l) { return l.from; })).forEach(function (d) {
        if (seen[d] || touched.indexOf(d) >= 0) return; seen[d] = 1; (by[r[2]] = by[r[2]] || []).push(d); }); }); });
    var ks = Object.keys(by); if (!ks.length) return "";
    return '<details class="sec"><summary><span>Also affects (one step away)</span><span class="n">' + Object.keys(seen).length + '</span></summary><div class="body"><p class="note">Pages that show something this update changed: these get rebuilt and rechecked when the update is processed.</p>' +
      ks.map(function (t) { return "<p><b>" + by[t].length + " " + esc(GI.TYPES[t].many.toLowerCase()) + "</b>: " + by[t].slice(0, 12).map(a).join(", ") + (by[t].length > 12 ? " and " + (by[t].length - 12) + " more" : "") + "</p>"; }).join("") + "</div></details>";
  }
  function allFacts(e) {
    var fs = GI.facts(e); if (!fs.length) return "";
    var src = GI.sources();
    return '<details class="sec" id="all-facts"><summary><span>Every fact and its source</span><span class="n">' + fs.length + '</span></summary><div class="body lvtable" tabindex="0" role="region" aria-label="Every fact on this page with its source"><table><thead><tr><th>Fact</th><th>Value</th><th>How sure</th><th>Source</th><th>Version</th></tr></thead><tbody>' +
      fs.map(function (f) { var s = src[f.src] || { name: f.src };
        var v = Array.isArray(f.v) && f.v.length > 6 && f.conf !== "CONFLICTING" ? f.v.length + " values (see Per level)" : val(f.key, f);
        return "<tr><td>" + esc(LABEL[f.key] || LVL[f.key] || f.key) + "</td><td>" + v + (f.note ? '<br><small>' + esc(f.note) + "</small>" : "") + "</td><td>" + esc(GI.CONF[f.conf].say) + " <small>(" + f.conf.toLowerCase() + ")</small>" + rv(f) + "</td><td>" + esc(s.name) +
          (s.approval && s.approval !== "approved" ? " <small>(" + esc(s.approval) + ")</small>" : "") + "</td><td>" + esc(f.ver) + (f.vs === "carried-forward" ? " <small>read before " + esc(GI.from().newest_patch) + ", no change announced</small>" : "") + "</td></tr>"; }).join("") +
      "</tbody></table></div></details>";
  }
  function sources(e) {
    var used = {}, src = GI.sources();
    GI.facts(e).forEach(function (f) { used[f.src] = 1; });
    GI.out(e.k).concat(GI.inc(e.k)).forEach(function (l) { used[l.src] = 1; });
    return '<p class="note"><b>Sources on this page:</b> ' + Object.keys(used).map(function (k) { var s = src[k] || { name: k }; return esc(s.name) + (s.licence ? " (" + esc(s.licence) + ")" : ""); }).join("; ") + ".</p>";
  }
  function page(k) {
    var e = GI.get(k);
    if (!e) return '<div class="card"><h1>Not found</h1><p>No record called “' + esc(k) + '”. <a href="#/">Search instead</a>.</p></div>';
    var T = GI.TYPES[e.t], html = '<p class="crumb"><a href="#/">Database</a> › <a href="#/browse/' + e.t + '">' + esc(T.many) + "</a></p>";
    var st = e.st && e.st !== "current" ? ' <span class="c c-PROVISIONAL" title="' + esc(GI.CONF.PROVISIONAL.tip) + '">' + esc(e.st) + "</span>" : "";
    html += '<div class="card"><span class="kind">' + esc(T.one) + "</span>" + st + "<h1>" + esc(e.n) + '</h1><p class="sub">' + esc(sub(e)) + "</p>" + keyTiles(e) + trustLine(e) + "</div>";
    var up = GI.fact(e, "update_status"); if (up) html += '<div class="banner"><b>' + esc(GI.CONF[up.conf].say) + ":</b> " + esc(up.v) + ". " + esc(up.note) + ".</div>";
    var ml = GI.fact(e, "monster_levels");
    if (e.t === "map" && ml && ml.v) html += '<div class="card"><b>Training here?</b> Monsters on this map are level ' + val("monster_levels", ml) + '. The training page works out EXP and mesos an hour for your character, job and gear; on the live site this links there with this map picked.</div>';
    var d = GI.fact(e, "description"); if (d && d.v) html += '<div class="card"><p>' + esc(d.v) + "</p></div>";
    var secs = (SECT[e.t] || []).map(function (s, i) { return section(e, s, i < 3); }).filter(Boolean);
    html += '<div class="grid"><div>' + secs.filter(function (_, i) { return i % 2 === 0; }).join("") + "</div><div>" + secs.filter(function (_, i) { return i % 2 === 1; }).join("") + "</div></div>";
    html += levelTable(e) + history(e) + reach(e) + otherFacts(e) + allFacts(e) + sources(e);
    return html;
  }
  function sub(e) {
    var bits = [];
    if (e.gid != null) bits.push(GI.TYPES[e.t].one + " id " + e.gid);
    if (e.t === "map") { var rg = GI.out(e.k, "in_region")[0]; if (rg) bits.push(name(rg.to)); }
    if (e.t === "skill") { var c = GI.inc(e.k, "teaches")[0]; if (c) bits.push(name(c.from) + " skill"); }
    if (e.t === "npc") { var on = GI.out(e.k, "npc_on").length; bits.push(on ? "found on " + on + " map" + (on > 1 ? "s" : "") : "no map placement recorded"); }
    return bits.join(" · ");
  }
  function otherFacts(e) {
    var keys = Object.keys(e.f).filter(function (k) { return k.indexOf("lv.") !== 0 && (KEY[e.t] || []).indexOf(k) < 0 && k !== "description" && k !== "update_status" && k !== "elem"; });
    if (!keys.length) return "";
    return '<details class="sec" open><summary><span>Details</span></summary><div class="body"><table class="facts"><tbody>' + keys.map(function (k) { var f = GI.fact(e, k); return "<tr><td>" + esc(LABEL[k] || k) + "</td><td>" + val(k, f) + tag(f.conf) + rv(f) + (f.note && f.conf !== "VERIFIED" ? '<br><small>' + esc(f.note) + "</small>" : "") + "</td></tr>"; }).join("") + "</tbody></table></div></details>";
  }
  function browse(t, filter) {
    var T = GI.TYPES[t]; if (!T) return page("x:" + t);
    var rows = GI.all(t), f = (filter || "").toLowerCase();
    var list = rows.filter(function (r) { return !f || r.low.indexOf(f) >= 0; });
    return '<p class="crumb"><a href="#/">Database</a></p><div class="card"><h1>' + esc(T.many) + '</h1><p class="sub">' + rows.length.toLocaleString("en-US") + " records</p>" + trustType(t) +
      '<label class="sr" for="bf">Filter ' + esc(T.many) + '</label><input id="bf" class="bf" type="search" placeholder="Filter ' + esc(T.many.toLowerCase()) + '…" value="' + esc(filter || "") + '"></div><div class="card"><ul class="list">' +
      list.slice(0, 300).map(function (r) { var p = preview(r); return "<li>" + a(r.k) + (p ? " <small>" + esc(p) + "</small>" : "") + "</li>"; }).join("") + "</ul>" +
      (list.length > 300 ? '<p class="note">Showing 300 of ' + list.length.toLocaleString("en-US") + ". Type to narrow the list.</p>" : "") + "</div>";
  }
  function trustType(t) {
    var c = GI.coverage(t), n = c.total; if (!n) return "";
    var bar = GI.CLASSES.map(function (k) { return c[k] ? '<i class="b-' + k + '" style="width:' + (c[k] / n * 100) + '%"></i>' : ""; }).join("");
    var words = GI.CLASSES.filter(function (k) { return c[k]; }).map(function (k) { return c[k].toLocaleString("en-US") + " " + GI.CONF[k].say.toLowerCase(); }).join(", ");
    return '<div class="trust"><span class="bar" role="img" aria-label="' + esc(words) + '">' + bar + "</span><span>" + esc(words) + "</span></div>";
  }
  function home() {
    var fr = GI.from();
    var html = '<div class="card"><h1>Everything in MapleStory Classic, linked</h1><p class="sub">Search once for a monster, item, map, quest, NPC, skill or class. Every page links to everything it touches, and every fact says where it came from and how sure we are.</p></div>';
    html += '<div class="tiles">' + ORDER.map(function (t) { return '<a class="tile" href="#/browse/' + t + '"><b>' + GI.count(t).toLocaleString("en-US") + "</b><span>" + esc(GI.TYPES[t].many) + "</span>" + trustType(t) + "</a>"; }).join("") + "</div>";
    html += '<div class="card"><h2>How sure are we?</h2><div class="legend">' + GI.CLASSES.map(function (k) { return '<span title="' + esc(GI.CONF[k].tip) + '"><i class="b-' + k + '"></i>' + esc(GI.CONF[k].say) + "</span>"; }).join("") + "</div>" +
      '<p class="note">Game data: ' + esc(fr.schema) + " export built " + esc(fr.built_at.slice(0, 10)) + ". The game is on update " + esc(fr.newest_patch) + "; the game files Club FM reads are older, so most facts were read before " + esc(fr.newest_patch) + " and carried forward where Nexon announced no change.</p>" +
      '<p class="note">Start with <a href="#/monster/snail">Snail</a>, <a href="#/item/red-potion">Red Potion</a>, <a href="#/map/henesys">Henesys</a>, <a href="#/skill/lucky-seven">Lucky Seven</a>, <a href="#/class/beginner">Beginner</a> or <a href="#/patch/3-0-0">Update 3.0.0</a>.</p></div>';
    return html;
  }
  function searchPage(q, t) {
    var res = GI.search(q, t, 200);
    return '<div class="card"><h1>Results for “' + esc(q) + '”</h1><p class="sub">' + res.length + (res.length === 200 ? "+" : "") + " matches" + (t ? " in " + esc(GI.TYPES[t].many.toLowerCase()) : "") + '</p></div><div class="card"><ul class="list">' +
      res.map(function (r) { return "<li>" + a(r.k) + " <small>" + esc(GI.TYPES[r.t].one) + (preview(r) ? " · " + esc(preview(r)) : "") + "</small></li>"; }).join("") + "</ul></div>";
  }

  // ---- routing
  function route() {
    var h = decodeURIComponent(location.hash.replace(/^#\/?/, "")), m = $("#main"), html;
    closeDrop();
    if (!h) html = home();
    else if (h.indexOf("search?") === 0) { var p = new URLSearchParams(h.slice(7)); html = searchPage(p.get("q") || "", p.get("t") || ""); }
    else if (h.indexOf("browse/") === 0) html = browse(h.slice(7));
    else { var i = h.indexOf("/"); html = page(h.slice(0, i) + ":" + h.slice(i + 1)); }
    m.innerHTML = html; window.scrollTo(0, 0);
    var h1 = m.querySelector("h1"); document.title = (h1 ? h1.textContent + " · " : "") + "Game database prototype · Club FM";
    if (h) m.focus({ preventScroll: true });
    var bf = $("#bf"); if (bf) bf.addEventListener("input", function () {
      var tmp = document.createElement("div"); tmp.innerHTML = browse(h.slice(7), bf.value);
      var cards = m.querySelectorAll(".card"); cards[1].innerHTML = tmp.querySelectorAll(".card")[1].innerHTML; });
  }

  GI.load(function (err) {
    if (err) { $("#main").innerHTML = '<p class="err">Could not load the game records (' + esc(err.message || err) + ").</p>"; return; }
    GI.CLASSES = Object.keys(GI.CONF);
    var fr = GI.from(); $("#vnote").textContent = "Game data from thread 06's database export (" + fr.schema + ", " + fr.built_at.slice(0, 16).replace("T", " ") + " UTC), newest update " + fr.newest_patch + ".";
    $("#foot").innerHTML = "Game facts: Classic World game files through maplestory.io, Nexon's patch notes, and the MapleStory Classic Wiki (CC BY-NC-SA 4.0). Market prices: Club FM scans, public summary after the members' hold. " + GI.keys().length.toLocaleString("en-US") + " records, " + GI.links().toLocaleString("en-US") + " links.";
    chips(); route();
    window.addEventListener("hashchange", route);
    var q = $("#q");
    q.addEventListener("input", drop);
    q.addEventListener("keydown", function (ev) {
      if (ev.key === "ArrowDown") { ev.preventDefault(); move(1); } else if (ev.key === "ArrowUp") { ev.preventDefault(); move(-1); }
      else if (ev.key === "Escape") closeDrop();
      else if (ev.key === "Enter") { ev.preventDefault(); if (sel >= 0 && hits[sel]) location.hash = href(hits[sel].k); else if (hits.length === 1) location.hash = href(hits[0].k); else if (q.value.trim()) location.hash = "#/search?q=" + encodeURIComponent(q.value.trim()) + (TYPE ? "&t=" + TYPE : ""); q.blur(); }
    });
    $("#sform").addEventListener("submit", function (ev) { ev.preventDefault(); });
    document.addEventListener("keydown", function (ev) { if (ev.key === "/" && document.activeElement !== q && !/INPUT|TEXTAREA|SELECT/.test(document.activeElement.tagName)) { ev.preventDefault(); q.focus(); } });
    document.addEventListener("click", function (ev) {
      if (!ev.target.closest("#sform")) closeDrop();
      var b = ev.target.closest("[data-more]"); if (b) { [].forEach.call(b.parentNode.querySelectorAll(".xtra"), function (r) { r.hidden = false; }); b.remove(); }
      if (ev.target.closest("#sres a")) { q.value = ""; }
      var j = ev.target.closest("[data-jump]"); if (j) { var d = document.getElementById(j.dataset.jump); if (d) { d.open = true; d.scrollIntoView(); d.querySelector("summary").focus(); } }
    });
  });
})();
