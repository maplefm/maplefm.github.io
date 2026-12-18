// Where a character can train: the eligibility model behind every training ranking (Dev Cycle 1, Dec 2026).
// Reachability is decided here, from world.json's own transport data, before any EXP, meso or potion number is worked out.
//   status: "accessible" | "accessible_with_requirements" | "inaccessible" | "unknown"
//   rankable: whether the map can be a training recommendation at all (towns, boss rooms, NPC-entry rooms are not)
//   reasons: [{code, text, source}]  requirements: [{code, text, cost|null, source}]
// Stable ids: map_id is the Classic World game-file map id; region_id is a slug of world.json's region.
// Works in the browser (window.TrainAccess) and in node (require), like classic-dmg.js.
(function (root) {
  "use strict";
  var VERSION = "train-access/1";
  // the sources each rule rests on (tools/training/provenance.json has the full list)
  var SRC = {
    portals: "world.json portals (MapleStory Classic Wiki map data, Nov 29 2026 copy; game-file map ids via maplestory.io)",
    boats: "world.json boats and cabs (MapleStory Classic Wiki NPC data, Nov 29 2026 copy)",
    npcs: "world.json npcs: every 1st job instructor stands on a Victoria Island map",
    mobs: "world.json mobs (game files via maplestory.io, wiki spawn counts)",
    owner: "owner rule, Dec 18 2026: after leaving Maple Island a character cannot return"
  };
  function slug(s) { return String(s || "unknown").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "unknown"; }
  var FIRST_JOB_NPCS = ["Dances with Balrog", "Grendel the Really Old", "Athena Pierce", "Dark Lord"];

  // ------------------------------------------------------------------ the transport graph, built once per world
  // walking, door and hidden portals; one-way boats (the Southperry ship and Florina Beach); cabs between towns.
  function graph(W) {
    if (W.__access) return W.__access;
    var M = W.maps, adj = {}, inbound = {};
    Object.keys(M).forEach(function (p) { adj[p] = []; inbound[p] = []; });
    function edge(a, b, kind, cost, extra) {
      if (!M[a] || !M[b] || a === b) return;
      var e = { to: b, kind: kind, cost: cost, unconfirmed: !!(extra && extra.unconfirmed), level: (extra && extra.level) || 0 };
      adj[a].push(e); inbound[b].push({ from: a, kind: kind });
    }
    Object.keys(M).forEach(function (p) {
      (M[p].portals || []).forEach(function (x) {
        // [to, kind, x, y, portal name, level]: the Southperry ship is listed as a "transport" portal
        var k = x[1] === "hidden" ? "hidden" : x[1] === "transport" ? "boat" : "walk";
        edge(p, x[0], k, k === "boat" ? null : 0, { level: x[5] || 0 });
      });
    });
    (W.boats || []).forEach(function (b) { edge(b[0], b[1], "boat", b[2], { unconfirmed: b[4] === "unconfirmed" || b[2] == null }); });
    (W.cabs || []).forEach(function (c) { edge(c[0], c[1], "cab", c[2]); });
    (W.vip || []).forEach(function (c) { edge(c[0], c[1], "cab", c[2]); });
    // the boat fare on the Southperry portal comes from the boats list
    Object.keys(adj).forEach(function (a) { adj[a].forEach(function (e) { if (e.kind === "boat" && e.cost == null) { var b = (W.boats || []).filter(function (x) { return x[0] === a && x[1] === e.to; })[0]; e.cost = b ? b[2] : null; if (!b || b[2] == null) e.unconfirmed = true; } }); });
    var G = { adj: adj, inbound: inbound };
    Object.defineProperty(W, "__access", { value: G, enumerable: false, configurable: true });
    return G;
  }
  // Maple Island: region name or a map id under 10,000,000 (the island's ids are 1 to 1021 today). Both are checked by tests.
  function onIsland(m) { return !!m && (m.region === "Maple Island" || (m.id > 0 && m.id < 10000000)); }
  // the maps a character can reach from where they stand, cheapest way first: [map] = {fare, hidden, boat, cab, unconfirmed}
  // free walking first, then hidden portals, then paid travel, so a map gets the easiest way in
  function reach(W, starts, allow) {
    var G = graph(W), best = {}, q = [];
    starts.forEach(function (s) { if (W.maps[s]) { best[s] = { fare: 0, hidden: false, paid: [], unconfirmed: false, steps: 0 }; q.push(s); } });
    function worse(a, b) { return (a.hidden ? 1 : 0) + (a.fare > 0 ? 2 : 0) > (b.hidden ? 1 : 0) + (b.fare > 0 ? 2 : 0) || ((a.hidden === b.hidden) && a.fare > b.fare); }
    for (var guard = 0; q.length && guard < 200000; guard++) {
      var u = q.shift(), cu = best[u];
      G.adj[u].forEach(function (e) {
        if (allow && !allow(e, u)) return;
        var c = { fare: cu.fare + (e.cost || 0), hidden: cu.hidden || e.kind === "hidden", paid: e.kind === "boat" || e.kind === "cab" ? cu.paid.concat([[u, e.to, e.kind, e.cost]]) : cu.paid, unconfirmed: cu.unconfirmed || e.unconfirmed, steps: cu.steps + 1, level: Math.max(cu.level || 0, e.level || 0) };
        if (!best[e.to] || worse(best[e.to], c)) { best[e.to] = c; q.push(e.to); }
      });
    }
    return best;
  }
  // a "hunt" map: has monsters, is not a town, has no boss in its spawns
  function huntable(W, m) {
    if (!m || m.type === "Town" || m.type === "Town interior" || m.type === "Trading hub" || !m.mobs || !m.mobs.length) return false;
    return !m.mobs.some(function (x) { var mb = W.mobs[x[0]]; return !mb || mb.boss || !mb.hp || mb.lv >= 150; });
  }

  // ------------------------------------------------------------------ the character's situation
  // island_status: "on_island" | "left" | "unknown". A job (any family but Beginner) means "left": the four 1st job
  // instructors are all on Victoria Island and nothing sails back. "unknown" is treated as "left" for rankings.
  function situation(ch) {
    var job = ch && ch.job || "Beginner", beginner = /^beginner$/i.test(job);
    var st = ch && ch.island_status;
    var where = !beginner ? "left" : st === "on_island" ? "on_island" : st === "left" ? "left" : "unknown";
    return { where: where, rankAs: where === "on_island" ? "on_island" : "left", forced: !beginner && st === "on_island" };
  }

  // ------------------------------------------------------------------ eligibility for every map
  function evaluate(W, ch) {
    var M = W.maps, G = graph(W), s = situation(ch), out = {};
    // where the character stands: Mushroom Town (Roger), the start, while on the island; Lith Harbor, where the ship lands, after
    var islandStarts = Object.keys(M).filter(function (p) { return onIsland(M[p]); });
    var fromIsland = reach(W, islandStarts.length ? [islandStarts.filter(function (p) { return M[p].type === "Town"; })[0] || islandStarts[0]] : [], function (e) { return e.kind !== "boat"; });
    var victoria = Object.keys(M).filter(function (p) { return !onIsland(M[p]) && M[p].type === "Town"; });
    var fromMain = reach(W, victoria.indexOf("Lith Harbor") >= 0 ? ["Lith Harbor"] : victoria.slice(0, 1));
    var R = s.rankAs === "on_island" ? fromIsland : fromMain;
    // maps only reached from an NPC-entry room (subway depots, jump quest steps): behind that NPC too
    var npcRooms = Object.keys(M).filter(function (p) { return !G.inbound[p].length && (s.rankAs === "on_island") === onIsland(M[p]); });
    var viaNpc = reach(W, npcRooms, function (e) { return e.kind !== "boat"; });
    Object.keys(M).forEach(function (p) {
      var m = M[p], e = { map_id: m.id || null, map_key: p, name: m.name || p, region_id: slug(m.region), status: "accessible", rankable: huntable(W, m), reasons: [], requirements: [] };
      var isl = onIsland(m), r = R[p];
      if (s.rankAs === "left" && isl) {
        e.status = "inaccessible";
        e.reasons.push({ code: "left_maple_island", text: s.where === "unknown" ? "Maple Island is only for characters still there; you haven't said you are, so it is left out" : "Maple Island can't be reached again after sailing to Victoria Island", source: SRC.boats + "; " + SRC.owner });
      } else if (s.rankAs === "on_island" && !isl) {
        e.status = "inaccessible";
        e.reasons.push({ code: "still_on_island", text: "On Maple Island: Victoria Island opens once you take the ship from Southperry", source: SRC.boats });
      } else if (!r && !G.inbound[p].length) {
        // no portal, boat or cab leads here: entered through an NPC (party quest stages, quest and job-test rooms, jump quests)
        e.status = "accessible_with_requirements"; e.rankable = false;
        e.reasons.push({ code: "npc_entry", text: "No portal leads here: an NPC sends you (party quest, quest room, job test or jump quest). Its entry rules aren't in our data", source: SRC.portals });
        e.requirements.push({ code: "npc_entry", text: "Entered through an NPC; requirements not in our data", cost: null, source: SRC.portals });
      } else if (!r && viaNpc[p]) {
        e.status = "accessible_with_requirements"; e.rankable = false;
        e.reasons.push({ code: "behind_npc_entry", text: "Only reached from a room an NPC sends you to", source: SRC.portals });
        e.requirements.push({ code: "npc_entry", text: "Behind an NPC-entry room; requirements not in our data", cost: null, source: SRC.portals });
      } else if (!r) {
        // the region has portals inside it but the data has no way in from where you are (Forgotten Hollow today):
        // kept rankable, flagged, so the page says the way in is unconfirmed rather than hiding a real training area
        e.status = "unknown";
        e.reasons.push({ code: "entrance_unknown", text: "The way into this area isn't in our map data", source: SRC.portals });
      } else {
        if (r.hidden) e.requirements.push({ code: "hidden_portal", text: "Reached through a hidden portal", cost: 0, source: SRC.portals });
        r.paid.forEach(function (x) { e.requirements.push({ code: x[2] === "boat" ? "boat_fare" : "cab_fare", text: (x[2] === "boat" ? "Ship " : "Cab ") + x[0] + " to " + x[1], cost: x[3] == null ? null : x[3], source: SRC.boats }); });
        if (r.level) e.requirements.push({ code: "level_gate", text: "A portal on the way needs level " + r.level, cost: 0, source: SRC.portals });
        if (r.unconfirmed) e.reasons.push({ code: "fare_unconfirmed", text: "A fare on the way is not confirmed", source: SRC.boats });
        if (e.requirements.length) e.status = "accessible_with_requirements";
      }
      // what the map data can't tell us, said rather than guessed
      if (m.mobs_partial && m.mobs_partial.length) e.reasons.push({ code: "spawns_partial", text: "Spawn counts incomplete for " + m.mobs_partial.join(", "), source: SRC.mobs });
      // a map with no way out (the Subway Depots past the Kerning jump quests): no potions, no leaving
      if (e.rankable && m.portals && !m.portals.some(function (x) { return x[0] !== p; })) { e.rankable = false; e.reasons.push({ code: "no_exit", text: "No portal leads out", source: SRC.portals }); }
      if (e.status === "inaccessible") e.rankable = false;
      out[p] = e;
    });
    return { version: VERSION, situation: s, maps: out };
  }
  // evidence the rule rests on, for tests and the audit: jobs are learned off the island, and nothing leads back to it
  function evidence(W) {
    var M = W.maps, G = graph(W), back = [], instructors = [];
    Object.keys(M).forEach(function (p) { if (!onIsland(M[p])) G.adj[p].forEach(function (e) { if (onIsland(M[e.to])) back.push([p, e.to, e.kind]); }); });
    Object.keys(M).forEach(function (p) { (M[p].npcs || []).forEach(function (n) { if (FIRST_JOB_NPCS.indexOf(n[0]) >= 0) instructors.push([n[0], p, M[p].region]); }); });
    return { ways_back_to_island: back, first_job_instructors: instructors };
  }
  var API = { VERSION: VERSION, evaluate: evaluate, situation: situation, onIsland: onIsland, huntable: huntable, graph: graph, reach: reach, evidence: evidence, slug: slug, SRC: SRC };
  if (typeof module !== "undefined" && module.exports) module.exports = API; else root.TrainAccess = API;
})(typeof window !== "undefined" ? window : this);
