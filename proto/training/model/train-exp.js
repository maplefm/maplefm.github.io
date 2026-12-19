// EXP needed to go from each level to the next, MapleStory Classic World (Club FM training model input).
// Built from the band rules below, not copied from a data file. Status: PROVISIONAL (reported, single lineage).
//   Levels 1-5:   (floor(L^2 / 2) + 15) * L
//   Levels 6-50:  q = floor(L^2 / 3); (q + 19) * q
//   Levels 51-89: previous level's value * 1.0548, truncated
//   Levels 90-99: previous level's value * 2.1, truncated (still being verified by the sites that publish it)
// Source of the rules: NiaMeowDB, "Leveling & Tables" formulas page (meowdb.com/msclassic/formulas/leveling),
// read Dec 18 2026. The same 99 values appear on two other public EXP tables (levels 1-89 on all three, 90-99 on two);
// none of them names an independent origin, so they count as one source, not three. No Nexon or wiki confirmation yet:
// one EXP-bar reading per band would confirm it (see docs/training/formula-provenance.md, M10).
(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory();
  else root.TrainExp = factory();
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";
  function band(L, prev) {
    if (L <= 5) return (Math.floor(L * L / 2) + 15) * L;
    if (L <= 50) { var q = Math.floor(L * L / 3); return (q + 19) * q; }
    if (L <= 89) return Math.floor(prev * 1.0548 + 1e-9);
    return Math.floor(prev * 2.1 + 1e-9);
  }
  var levels = {}, prev = 0, bands = {};
  for (var L = 1; L <= 99; L++) {
    prev = band(L, prev); levels[String(L)] = prev;
    bands[String(L)] = L <= 5 ? "1-5" : L <= 50 ? "6-50" : L <= 89 ? "51-89" : "90-99";
  }
  return {
    schema: "clubfm.exp_table/1",
    levels: levels,
    bands: bands,
    status: { "1-5": "PROVISIONAL", "6-50": "PROVISIONAL", "51-89": "PROVISIONAL", "90-99": "PROVISIONAL_UNVERIFIED" },
    source: "NiaMeowDB leveling formulas (meowdb.com/msclassic/formulas/leveling), read 2026-12-18; same values on two other public tables; not yet confirmed by Nexon, the wiki or a Club FM reading",
    game_version: "reported for v1.0.0 to v2.0.x; no EXP change in the v3.0.0 (Dec 9) or v3.1.0 (Dec 17) Nexon notes",
    max_level: 100
  };
});
