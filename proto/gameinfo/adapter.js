/* Game information prototype: the only code that knows the record format.
   It reads data/records.json, which tools/import-gamedb.cjs makes from thread 06's canonical game database export
   (gamedb/0.1) plus three separate layers (market observations, patches, calculations). Facts and links are packed:
   sources, versions and classes are numbers into data.lists. The page only asks for entities, links and sources here. */
(function () {
  "use strict";
  var TYPES = {
    monster: { one: "Monster", many: "Monsters", path: "/monster/" },
    item: { one: "Item", many: "Items", path: "/item/" },
    map: { one: "Map", many: "Maps", path: "/map/" },
    quest: { one: "Quest", many: "Quests", path: "/quest/" },
    npc: { one: "NPC", many: "NPCs", path: "/npc/" },
    shop: { one: "Shop", many: "Shops", path: "/shop/" },
    skill: { one: "Skill", many: "Skills", path: "/skill/" },
    "class": { one: "Class", many: "Classes", path: "/class/" },
    recipe: { one: "Recipe", many: "Recipes", path: "/recipe/" },
    region: { one: "Region", many: "Regions", path: "/region/" },
    patch: { one: "Patch", many: "Patches", path: "/patch/" }
  };
  // section 8 classes, with the plain words a player sees. "mark" false = no visible tag (a confirmed fact needs none).
  var CONF = {
    VERIFIED: { say: "Confirmed", mark: false, tip: "From the game files or Nexon's notes, for the data version shown." },
    OBSERVED: { say: "Seen", mark: true, tip: "Measured on the market, with the date and sample size shown." },
    CORROBORATED: { say: "Cross-checked", mark: true, tip: "Two independent sources agree." },
    CALCULATED: { say: "Worked out", mark: true, tip: "Calculated from confirmed figures, with the formula shown." },
    ESTIMATED: { say: "Estimate", mark: true, tip: "Based on stated assumptions; could be off." },
    PROVISIONAL: { say: "Unconfirmed", mark: true, tip: "From an approved source that has not been checked against the game files yet." },
    CONFLICTING: { say: "Sources disagree", mark: true, tip: "Two sources give different answers; the page says which one it shows." },
    OUTDATED: { say: "Out of date", mark: true, tip: "A later update changed this and the new value is not known yet." },
    UNKNOWN: { say: "Unknown", mark: true, tip: "No approved source has this yet." }
  };
  var R, IN = {}, OUT = {}, LIST = [];

  function index(data) {
    R = data; IN = {}; OUT = {}; LIST = [];
    R.x.forEach(function (x, i) { (OUT[x[0]] = OUT[x[0]] || []).push(i); (IN[x[2]] = IN[x[2]] || []).push(i); });
    Object.keys(R.e).forEach(function (k) {
      var e = R.e[k]; e.k = k;
      LIST.push({ k: k, t: e.t, n: e.n, low: e.n.toLowerCase(), id: e.gid != null ? String(e.gid) : "" });
    });
    // how connected a record is: breaks ties so the Snail monster comes before the Snail pet
    LIST.forEach(function (r) { r.deg = (OUT[r.k] || []).length + (IN[r.k] || []).length; var c = R.e[r.k].f.cash; r.cash = c && c[0] === true ? 1 : 0; });
  }
  function load(cb) {
    if (window.__GI_DATA) { index(window.__GI_DATA); return cb(); }
    fetch("data/records.json").then(function (r) { return r.json(); }).then(function (d) { index(d); cb(); })
      .catch(function (err) { cb(err); });
  }
  function link(i) { var x = R.x[i]; return { from: x[0], rel: x[1], to: x[2], a: x[3] || {}, src: R.lists.src[x[4]], conf: R.lists.cls[x[5]], flags: x[6] || [] }; }
  function out(k, rel) { return (OUT[k] || []).map(link).filter(function (l) { return !rel || l.rel === rel; }); }
  function inc(k, rel) { return (IN[k] || []).map(link).filter(function (l) { return !rel || l.rel === rel; }); }
  function unpack(f) { return { v: f[0], src: R.lists.src[f[1]], conf: R.lists.cls[f[2]], note: f[3] || "", ver: f[4] === "" || f[4] == null ? "" : R.lists.ver[f[4]], vs: f[5] === 1 ? "carried-forward" : f[5] === 2 ? "current-version" : "", flags: f[6] || [] }; }
  function fact(e, key) { var f = e.f[key]; return f ? unpack(f) : null; }
  function facts(e) { return Object.keys(e.f).map(function (k) { var u = unpack(e.f[k]); u.key = k; return u; }); }

  // one search over every type: exact name, then name start, then word start, then anywhere; ids match exactly
  function search(q, type, limit) {
    q = (q || "").trim().toLowerCase(); if (!q) return [];
    var res = [];
    for (var i = 0; i < LIST.length; i++) {
      var r = LIST[i]; if (type && r.t !== type) continue;
      var s = r.low === q || r.id === q ? 0 : r.low.indexOf(q) === 0 ? 1 : (" " + r.low).indexOf(" " + q) >= 0 ? 2 : r.low.indexOf(q) >= 0 ? 3 : -1;
      if (s >= 0) res.push([s, r.n.length, r]);
    }
    var TW = { monster: 0, map: 1, quest: 2, npc: 3, skill: 4, "class": 5, item: 6, recipe: 7, region: 8, patch: 9 };
    res.sort(function (a, b) { return a[0] - b[0] || a[2].cash - b[2].cash || (b[2].deg > 0) - (a[2].deg > 0) || a[1] - b[1] || (a[2].low === b[2].low ? a[2].k.length - b[2].k.length : 0) || TW[a[2].t] - TW[b[2].t] || b[2].deg - a[2].deg || (a[2].n < b[2].n ? -1 : 1); });
    return res.slice(0, limit || 40).map(function (x) { return x[2]; });
  }
  function all(type) { return LIST.filter(function (r) { return r.t === type; }).sort(function (a, b) { return a.n < b.n ? -1 : 1; }); }
  // facts by confidence class, for one record or for every record of a type
  function coverage(type) {
    var c = { total: 0 };
    Object.keys(R.e).forEach(function (k) { var e = R.e[k]; if (type && e.t !== type) return;
      Object.keys(e.f).forEach(function (fk) { var cl = R.lists.cls[e.f[fk][2]]; c[cl] = (c[cl] || 0) + 1; c.total++; }); });
    return c;
  }
  window.GI = {
    load: load, TYPES: TYPES, CONF: CONF, get: function (k) { return R.e[k] || null; }, out: out, inc: inc, fact: fact, facts: facts,
    search: search, all: all, coverage: coverage, count: function (t) { return LIST.filter(function (r) { return r.t === t; }).length; },
    sources: function () { return R.sources; }, from: function () { return R.from; }, schema: function () { return R.schema; },
    links: function () { return R.x.length; }, keys: function () { return Object.keys(R.e); }
  };
})();
