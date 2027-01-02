// MapleStory Classic damage engine: how hard a character hits a monster, how often it lands and how fast it kills.
// Numbers come from the Classic World game files (assets/classic-skills.json: skills, weapons, stars and arrows).
// Formulas are the Classic models checked against several guides; none has an in-game capture yet, so every result
// is an estimate. Works in the browser (window.ClassicDmg) and in node (require) for the tests.
(function (root) {
  "use strict";

  // ------------------------------------------------------------------ jobs and builds
  // fam: the 1st job family. base: the 1st job book. job: the 2nd job book. w: weapon classes the job uses.
  var JOBS = {
    Beginner: { fam: "Beginner", w: ["1H Sword", "Dagger", "Claw", "Bow", "Wand"] },
    Warrior: { fam: "Warrior", base: 100, w: ["2H Sword", "1H Sword", "2H Axe", "1H Axe", "2H Blunt", "1H Blunt", "Spear", "Polearm"] },
    Fighter: { fam: "Warrior", base: 100, job: 110, w: ["2H Sword", "1H Sword", "2H Axe", "1H Axe"] },
    Page: { fam: "Warrior", base: 100, job: 120, w: ["2H Sword", "1H Sword", "2H Blunt", "1H Blunt"] },
    Spearman: { fam: "Warrior", base: 100, job: 130, w: ["Spear", "Polearm"] },
    Magician: { fam: "Magician", base: 200, w: ["Wand", "Staff"] },
    "Fire Poison Wizard": { fam: "Magician", base: 200, job: 210, w: ["Wand", "Staff"] },
    "Ice Lightning Wizard": { fam: "Magician", base: 200, job: 220, w: ["Wand", "Staff"] },
    Cleric: { fam: "Magician", base: 200, job: 230, w: ["Wand", "Staff"] },
    Bowman: { fam: "Bowman", base: 300, w: ["Bow", "Crossbow"] },
    Hunter: { fam: "Bowman", base: 300, job: 310, w: ["Bow"] },
    Crossbowman: { fam: "Bowman", base: 300, job: 320, w: ["Crossbow"] },
    Thief: { fam: "Thief", base: 400, w: ["Claw", "Dagger"] },
    Assassin: { fam: "Thief", base: 400, job: 410, w: ["Claw"] },
    Bandit: { fam: "Thief", base: 400, job: 420, w: ["Dagger", "Claw"] }
  };
  // build types. A sindit is a Bandit who keeps a claw and Lucky Seven, then swaps to a dagger and Savage Blow.
  // base: the saved type the account Worker knows (a hybrid saves as its base). stats: how typical() splits points.
  // swap: a fixed level the claw goes away. reset: at the swap, Lucky Seven's points move into the Bandit book.
  // desc: the plain line under the build picker. stat: the "Typical:" stat note when it differs from the job's.
  var BUILDS = {
    pure: { name: "Standard", jobs: null, desc: "The usual build for the job." },
    assassin: { name: "Assassin (claw)", jobs: ["Thief", "Assassin"], w: "Claw", desc: "Claw and Lucky Seven. LUK, and what the weapon needs." },
    bandit: { name: "Pure Bandit (dagger)", jobs: ["Thief", "Bandit"], w: "Dagger", desc: "Dagger from the start: Double Stab, then Savage Blow. LUK, and what the weapon needs." },
    sindit: { name: "Sindit (claw, then dagger)", jobs: ["Thief", "Bandit"], w: "Claw", w2: "Dagger", desc: "Bandit who kept Lucky Seven and throws until a dagger and Savage Blow hit harder, then swaps." },
    sindit36: { name: "Sindit (dagger at 36)", base: "sindit", jobs: ["Thief", "Bandit"], w: "Claw", w2: "Dagger", swap: 36, desc: "Sindit who swaps to a dagger and Savage Blow at level 36." },
    sinditreset: { name: "Sindit (reset at 40)", base: "sindit", jobs: ["Thief", "Bandit"], w: "Claw", w2: "Dagger", swap: 40, reset: true, desc: "Throws Lucky Seven to 40, then resets those points into Savage Blow and plays as a Bandit." },
    dexassassin: { name: "Dexless Assassin (claw)", base: "assassin", jobs: ["Thief", "Assassin"], w: "Claw", stats: "dexless", desc: "Assassin with no DEX past the base 4: all LUK. Only claws without a DEX need, so less damage and more misses.", stat: "all LUK, DEX 4" },
    dexless: { name: "Dexless warrior", base: "pure", jobs: ["Warrior", "Fighter", "Page", "Spearman"], stats: "dexless", desc: "Warrior with DEX left at 4: all STR. Only weapons without a DEX need, so usually less damage and more misses.", stat: "all STR, DEX 4" },
    lukmage: { name: "LUK mage", base: "pure", jobs: ["Magician", "Fire Poison Wizard", "Ice Lightning Wizard", "Cleric"], stats: "luk", desc: "Mage who raises LUK with the level (for thief gear): less INT, a little more accuracy.", stat: "LUK = level, rest INT" }
  };
  // the build types a job can pick, in picker order (Standard first for non-thieves)
  function buildTypes(job) {
    var fam = (JOBS[job] || {}).fam, out = fam === "Thief" ? [] : ["pure"];
    Object.keys(BUILDS).forEach(function (k) { if (BUILDS[k].jobs && BUILDS[k].jobs.indexOf(job) >= 0) out.push(k); });
    return out;
  }
  function isSwap(type) { return !!(BUILDS[type] && BUILDS[type].w2); }
  function baseType(type) { return (BUILDS[type] && BUILDS[type].base) || type; }
  // classicrank job names to ours
  var JOB_ALIAS = { "Fire/Poison Wizard": "Fire Poison Wizard", "Fire/Poison": "Fire Poison Wizard", "F/P Wizard": "Fire Poison Wizard", "Wizard (Fire, Poison)": "Fire Poison Wizard", "Wizard (Fire/Poison)": "Fire Poison Wizard",
    "Ice/Lightning Wizard": "Ice Lightning Wizard", "Ice/Lightning": "Ice Lightning Wizard", "I/L Wizard": "Ice Lightning Wizard", "Wizard (Ice, Lightning)": "Ice Lightning Wizard", "Wizard (Ice/Lightning)": "Ice Lightning Wizard",
    Swordman: "Warrior", Swordsman: "Warrior", Archer: "Bowman", Rogue: "Thief", Mage: "Magician" };
  function jobName(s) { if (!s) return ""; s = String(s).trim(); if (JOBS[s]) return s; if (JOB_ALIAS[s]) return JOB_ALIAS[s]; var k = Object.keys(JOBS).filter(function (j) { return j.toLowerCase() === s.toLowerCase(); })[0]; return k || ""; }

  // weapon multiplier on the primary stat. Ordinary attacks roll 60% swing, 40% stab.
  // v3.0.0 (Dec 9 2026) raised four of them; Nexon's notes only say "increased". From the v3.0.0 client: one-handed
  // sword and wand and staff 1.8 to 2.0 (+11%), one-handed axe and blunt swing 2.4 to 2.6 (+8%) and stab 1.2 to 1.4
  // (+17%), crossbow shots 2.5 to 2.7 (+8%). Two-handed weapons, spear, polearm, dagger, bow and claw did not move.
  var WMULT = { "1H Sword": [2.0, 2.0], "2H Sword": [2.5, 2.5], "1H Axe": [2.6, 1.4], "1H Blunt": [2.6, 1.4], "2H Axe": [3.0, 2.0], "2H Blunt": [3.0, 2.0],
    Spear: [1.5, 3.5], Polearm: [3.5, 1.5], Dagger: [1.0, 2.0], Wand: [2.0, 2.0], Staff: [2.0, 2.0] };
  var RANGED = { Bow: 2.5, Crossbow: 2.7, Claw: 2.5 };
  // the stat-window weapon class for each skill's weapon codes in the game files
  var WCODE = { 30: "1H Sword", 31: "1H Axe", 32: "1H Blunt", 33: "Dagger", 40: "2H Sword", 41: "2H Axe", 42: "2H Blunt", 43: "Spear", 44: "Polearm", 45: "Bow", 46: "Crossbow", 47: "Claw" };
  // mastery skill and booster for each weapon class (skill ids)
  var MASTERY = { "1H Sword": [1100000, 1200000], "2H Sword": [1100000, 1200000], "1H Axe": [1100001], "2H Axe": [1100001], "1H Blunt": [1200001], "2H Blunt": [1200001],
    Spear: [1300000], Polearm: [1300001], Bow: [3100000], Crossbow: [3200000], Claw: [4100000], Dagger: [4200000] };
  var BOOSTER = { "1H Sword": [1101002, 1201002], "2H Sword": [1101002, 1201002], "1H Axe": [1101003], "2H Axe": [1101003], "1H Blunt": [1201003], "2H Blunt": [1201003],
    Spear: [1301002], Polearm: [1301003], Bow: [3101001], Crossbow: [3201001], Claw: [4101000], Dagger: [4201000] };
  // animation frames (ms) from the game files; the time an attack takes is these, scaled by the speed tier
  var FRAMES = { swing: [300, 150, 350], stabO: [350, 450], stabT: [300, 100, 350], shoot1: [300, 150, 350], shoot2: [160, 160, 250, 100, 150],
    savage: [120, 120, 120, 120, 120, 120, 120, 120], alert2: [200, 200, 200], rush: [100, 300] };
  function actionMs(frames, tier) {
    tier = Math.max(0, Math.min(10, tier)); var s = 0;
    frames.forEach(function (d) { s += Math.floor(Math.abs(d) * (10 + tier) / 16); });
    return 30 * Math.ceil(s / 30);
  }

  // attack skills the model knows how to use. kind p = physical, m = magic.
  // w: weapon classes it needs (null: any the job holds). mult: fixed multiplier (Lucky Seven 3.0 with mastery 0.5).
  var ATTACKS = {
    basic: { name: "Regular attack", kind: "p" },
    1001001: { kind: "p" }, // Power Strike
    1001002: { kind: "p", targets: 6 }, // Slash Blast (no target count in the files; the description says 6)
    2001002: { kind: "m" }, // Energy Bolt
    2001003: { kind: "m" }, // Magic Claw
    2101003: { kind: "m" }, // Fire Arrow
    2101004: { kind: "m" }, // Poison Breath (explosion)
    2201003: { kind: "m" }, // Cold Beam
    2201004: { kind: "m" }, // Thunder Bolt
    2301004: { kind: "m" }, // Holy Arrow
    2301001: { kind: "heal" }, // Heal, hurts undead
    3001001: { kind: "p", w: ["Bow", "Crossbow"] }, // Arrow Blow
    3001002: { kind: "p", w: ["Bow", "Crossbow"] }, // Double Shot
    3101004: { kind: "p", w: ["Bow"] }, // Arrow Bomb (explosion)
    3201004: { kind: "p", w: ["Crossbow"] }, // Iron Arrow
    4001002: { kind: "p", w: ["Dagger"], stab: true }, // Double Stab: always a stab
    4001003: { kind: "p", w: ["Claw"], mult: 3.0, mf: 0.5 }, // Lucky Seven
    4101002: { kind: "p", w: ["Claw"] }, // Drain
    4201003: { kind: "p", w: ["Dagger"], stab: true, frames: "savage" }, // Savage Blow
    1101005: { kind: "p", frames: "rush", cd: 2 }, 1201005: { kind: "p", frames: "rush", cd: 2 }, 1301005: { kind: "p", frames: "rush", cd: 2 } // Rush
  };

  // typical skill order by job (where skill points go first). Points: 1 at level 10 then 3 a level; again at 30.
  var ORDER = {
    100: [[1001001, 20], [1000002, 15], [1001002, 20], [1000000, 10]],
    110: [["mastery", 20], ["booster", 20], [1101004, 30], [1101005, 20]],
    120: [["mastery", 20], ["booster", 20], [1201005, 20]],
    130: [["mastery", 20], ["booster", 20], [1301005, 20]],
    200: [[2001002, 1], [2001003, 20], [2000000, 10], [2001001, 15]],
    210: [[2101003, 30], [2101000, 20], [2101004, 30]],
    220: [[2201003, 30], [2201004, 30], [2201000, 20]],
    230: [[2301001, 30], [2301004, 30], [2301003, 20]],
    300: [[3001001, 20], [3000000, 15], [3001000, 20], [3001002, 20]],
    310: [["mastery", 20], ["booster", 20], [3101004, 30]],
    320: [["mastery", 20], ["booster", 20], [3201004, 30]],
    "400claw": [[4001003, 20], [4000000, 15], [4000001, 8]],
    "400dagger": [[4001002, 20], [4000000, 15], [4000001, 8]],
    410: [["mastery", 20], ["booster", 20], [4100001, 30], [4101002, 30]],
    420: [[4201003, 30], ["mastery", 20], ["booster", 20]]
  };
  // stars and arrows a typical player uses by level (an assumption, shown on the page)
  function typicalAmmo(D, cls, L) {
    var a = D.ammo[cls] || []; if (!a.length) return [null, 0];
    if (cls !== "Claw") return a[Math.min(a.length - 1, 1)];
    return a[Math.min(a.length - 1, L < 20 ? 0 : L < 30 ? 1 : L < 40 ? 2 : L < 50 ? 3 : L < 60 ? 4 : 5)];
  }
  // the best clean weapon for the level: the most attack (magic attack for mages), the faster one on a tie. Only weapons
  // players can get (w[6], tools/weaponsource.py), and with can given only those whose needs (w[5]) pass it
  function typicalWeapon(D, cls, L, mage, can) {
    var best = null;
    (D.weapons[cls] || []).forEach(function (w) {
      if (w[1] > L || w[6] === 0 || (can && w[5] && !can(w[5]))) return; var v = mage ? w[3] : w[2], b = best && (mage ? best[3] : best[2]);
      if (!best || v > b || (v === b && w[4] < best[4])) best = w;
    });
    return best;
  }

  function lvOf(sk, field, lv) { var v = sk && sk.lv[field]; if (v == null || !lv) return 0; return Array.isArray(v) ? (v[Math.min(lv, v.length) - 1] || 0) : v; }

  function Engine(D) {
    var S = D.skills;
    function sk(id) { return S[String(id)]; }
    function jobBooks(job) { var j = JOBS[job] || JOBS.Beginner, b = []; if (j.base) b.push(j.base); if (j.job) b.push(j.job); return b; }
    // weapon class this build uses at level L
    function weaponAt(b, L) { var bt = BUILDS[b.type] || {}; if (bt.w2 && L >= (b.swap || 999)) return b.w2 || bt.w2; return b.w || bt.w || (JOBS[b.job] || JOBS.Beginner).w[0]; }

    // ---------------------------------------------------------------- a typical character (generic mode)
    function typical(job, L, type, swap) {
      job = jobName(job) || "Beginner"; if (L < 10) job = job === "Beginner" ? "Beginner" : job;
      var J = JOBS[job], fam = J.fam, total = 25 + 5 * (L - 1);
      var b = { lv: L, job: job, type: type || (fam === "Thief" ? (job === "Bandit" ? "bandit" : "assassin") : "pure"), generic: true, gearAcc: 0, notes: [] };
      var bt = BUILDS[b.type] || BUILDS.pure; b.w = bt.w || J.w[0]; if (bt.w2) { b.w2 = bt.w2; b.swap = bt.swap || swap || null; }
      // stats: an assumption per family and build, shown on the page
      if (fam === "Warrior") { b.dex = bt.stats === "dexless" ? 4 : Math.max(4, Math.min(L, total - 12)); b.int = 4; b.luk = 4; b.str = total - b.dex - 8; }
      else if (fam === "Magician") { b.str = 4; b.dex = 4; b.luk = bt.stats === "luk" ? Math.max(4, Math.min(L, total - 12)) : 4; b.int = total - 8 - b.luk; }
      else if (fam === "Bowman") { b.str = 4; b.int = 4; b.luk = 4; b.dex = total - 12; }
      else if (fam === "Thief" && bt.stats === "str") { b.luk = 4; b.int = 4; b.dex = Math.min(25, total - 8); b.str = total - b.dex - 8; }
      else if (fam === "Thief") { b.str = 4; b.int = 4; b.dex = 4; b.luk = total - b.dex - 8; }
      else { b.str = Math.max(4, total - 12); b.dex = 4; b.int = 4; b.luk = 4; }
      // from level 10 on, points and weapon follow one plan the character can really play (see plan)
      b.gear = {};
      if (fam !== "Beginner" && L >= 10) { var pl = plan(b, L); ST.forEach(function (k) { b[k] = pl.stats[k]; }); }
      function can(n) { return ST.every(function (k, i) { return b[k] >= n[i]; }); }
      // gear for each weapon the build will hold
      [b.w, b.w2].forEach(function (c) { if (c) b.gear[c] = pl && pl.held[c] ? gearOf(pl.held[c], c, L) : gearOf(typicalWeapon(D, c, L, fam === "Magician", can), c, L); });
      // the other weapons it has for a map where they kill faster; a sindit who swaps when the dagger is better keeps the claw too
      b.bag = pl ? pl.bag.filter(function (x) { return x[1] !== pl.held[x[0]] || (b.type === "sindit" && x[0] !== weaponAt(b, L)); }).filter(function (x) { return x[0] === weaponAt(b, L) || b.type === "sindit" && x[0] === "Claw"; }).map(function (x) { return [x[0], gearOf(x[1], x[0], L)]; }) : [];
      b.skills = typicalSkills(b, L);
      if (bt.w2 && !b.swap) { var sw = SWAPS || (SWAPS = swapLevel()); if (L >= sw) return typical(job, L, type, sw); b.swap = sw; }
      return b;
    }
    var ST = ["str", "dex", "int", "luk"], MAINS = { Warrior: "str", Magician: "int", Bowman: "dex", Thief: "luk" }, plans = {}, SWAPS = 0;
    function gearOf(w, c, L) { var a = typicalAmmo(D, c, L); return { name: w ? w[0] : "no weapon", watk: w ? w[2] : 0, matk: w ? w[3] : 0, spd: w ? w[4] : 6, ammo: a[0], ammoAtk: a[1] || 0, ammoCost: a[2] || 0 }; }
    // Level by level from 10: which weapon the build is after (the one that hits hardest once its needs are paid for, out of
    // those players can get), where the 5 points of the level go (its needs first, the rest into the main stat) and what
    // it wears by then. Points once spent stay spent and a weapon is only changed for one that hits harder, so nobody gets
    // weaker by a level. Dexless builds and LUK mages keep their split and hold the best they can wear.
    function plan(b, L) {
      var bt = BUILDS[b.type] || {}, J = JOBS[b.job], fam = J.fam, main = MAINS[fam], key = [b.job, b.type, b.swap || 0].join("|"), P = plans[key] || (plans[key] = []);
      if (P[L]) return P[L];
      for (var l = Math.max(10, P.length); l <= L; l++) {
        var early = l < 30 && J.base ? Object.keys(JOBS).filter(function (n) { return JOBS[n].base === J.base && !JOBS[n].job; })[0] : b.job, was = P[l - 1];
        var c = { lv: l, job: early, type: b.type, w: bt.w || JOBS[early].w[0], w2: bt.w2, swap: b.swap || (bt.w2 ? 999 : null), gearAcc: 0, gear: {} }, cls = weaponAt(c, l), total = 25 + 5 * (l - 1);
        c.skills = typicalSkills(c, l);
        var st = { str: 4, dex: 4, int: 4, luk: 4 }, held = {}; if (was) { ST.forEach(function (k) { st[k] = was.stats[k]; }); Object.keys(was.held).forEach(function (k) { held[k] = was.held[k]; }); }
        if (bt.stats === "luk") st.luk = Math.max(4, Math.min(l, total - 12));
        function rest(o) { var x = total; ST.forEach(function (k) { if (k !== main) x -= o[k]; }); return x; }
        function power(w, o) { ST.forEach(function (k) { c[k] = o[k]; }); c.gear[cls] = gearOf(w, cls, l); var t = 0; attacks(c).forEach(function (a) { if (!a.undeadOnly) t = Math.max(t, a.avgHit * a.lines / a.ms); }); return t; }
        function wears(w, o) { return !w[5] || ST.every(function (k, i) { return o[k] >= w[5][i]; }); }
        st[main] = rest(st); var goal = null, V = fam === "Magician" ? 3 : 2, list = (D.weapons[cls] || []).filter(function (w) { return w[1] <= l && w[6] !== 0; });
        // of some weapons, the one with the most attack out of those that hit about as hard as the hardest (a faster one
        // with less attack can come out a hair ahead on paper; it stays in the bag)
        function pick(c0) { var hi = 0, b0 = null; c0.forEach(function (x) { hi = Math.max(hi, x.v); }); c0.forEach(function (x) { if (x.v >= hi * 0.95 && (!b0 || x.w[V] > b0.w[V] || (x.w[V] === b0.w[V] && x.w[4] < b0.w[4]))) b0 = x; }); return b0; }
        if (!bt.stats) {
          var can = list.map(function (w) { var o = {}; ST.forEach(function (k, i) { o[k] = k === main ? 0 : Math.max(st[k], w[5] ? w[5][i] : 0); }); o[main] = rest(o); return { w: w, o: o, v: wears(w, o) ? power(w, o) : -1 }; }).filter(function (x) { return x.v >= 0; });
          goal = (pick(can) || {}).o;
        }
        // at level 10 every point is free, later only the level's own 5
        if (goal) { var left = was ? st[main] - was.stats[main] : 1e9; ST.forEach(function (k) { if (k === main) return; var n = Math.max(0, Math.min(left, goal[k] - st[k])); st[k] += n; left -= n; }); st[main] = rest(st); }
        var hold = (pick(list.filter(function (w) { return wears(w, st); }).map(function (w) { return { w: w, v: power(w, st) }; })) || {}).w || null;
        held[cls] = hold;
        // what it wore before and is still better at something (more attack, or faster) stays in the bag
        var bag = (was ? was.bag : []).slice();
        if (hold && !bag.some(function (x) { return x[1] === hold; })) bag.push([cls, hold]);
        bag = bag.filter(function (x) { return !bag.some(function (y) { return y !== x && y[0] === x[0] && y[1][V] >= x[1][V] && y[1][4] <= x[1][4] && (y[1][V] > x[1][V] || y[1][4] < x[1][4]); }); });
        P[l] = { stats: st, held: held, bag: bag };
      }
      return P[L];
    }
    // a monster of about this level: the middle of those on the maps; hp: that many times the middle
    function usual(L, hp) { return { lv: L, hp: Math.round((hp || 1) * 0.225 * Math.pow(L, 2.4)), wdef: 15, mdef: 15, eva: 0 }; }
    // where skill points go: the job's usual order, at the level given
    function typicalSkills(b, L) {
      var out = {}, J = JOBS[b.job];
      function spend(order, pts, w) {
        order.forEach(function (o) {
          if (pts <= 0) return; var id = o[0];
          if (id === "mastery" || id === "booster") { var ids = (id === "mastery" ? MASTERY : BOOSTER)[w] || []; id = ids.filter(function (x) { return sk(x) && Math.floor(x / 10000) === J.job; })[0]; if (!id) return; }
          if (!sk(id)) return; var n = Math.min(o[1], sk(id).max, pts); out[id] = n; pts -= n;
        });
      }
      var moved = 0;
      if (L >= 10 && J.base) {
        var key = J.base === 400 ? (b.w === "Dagger" ? "400dagger" : "400claw") : J.base;
        // a sindit or Bandit keeps Lucky Seven from the claw days; a pure bandit learns Double Stab
        spend(ORDER[key], 1 + 3 * (Math.min(L, 30) - 10));
        // a reset sindit: from the swap level, Lucky Seven's points go into the Bandit book (Savage Blow first)
        if ((BUILDS[b.type] || {}).reset && J.job && L >= (b.swap || 999) && out[4001003]) { moved = out[4001003]; delete out[4001003]; }
      }
      if (L >= 30 && J.job) spend(ORDER[J.job], 1 + 3 * (L - 30) + moved, b.w2 && L >= (b.swap || 999) ? b.w2 : b.w2 || b.w);
      return out;
    }

    // ---------------------------------------------------------------- the character's numbers
    function acc(b) {
      var fam = (JOBS[b.job] || JOBS.Beginner).fam, L = b.lv, c = 1.2 * b.dex + 2 * L + 0.6 * b.luk, a;
      if (fam === "Magician") a = Math.floor((1.2 * b.int + 2 * L + 0.6 * b.luk) / 5.1 + 20);
      else if (fam === "Warrior") a = Math.floor(c / 2.5 + 10);
      else if (fam === "Bowman") a = Math.floor(c / 4.8 + 20);
      else if (fam === "Thief") a = Math.floor(c / 4 + 15);
      else a = Math.floor(c / 2.5 + 5);
      // passives: Precise Strikes, Nimble Body, Sword Mastery; Focus counted as kept up
      [1000002, 4000000].forEach(function (id) { a += lvOf(sk(id), "acc", b.skills[id] || 0); });
      var w = weaponAt(b, L); [1100000, 1200000].forEach(function (id) { if ((w === "1H Sword" || w === "2H Sword") && b.skills[id]) a += lvOf(sk(id), "x", b.skills[id]); });
      if (b.skills[3001000]) a += lvOf(sk(3001000), "acc", b.skills[3001000]);
      if (b.accTotal) return b.accTotal;   // the player's own stat-window number wins
      return a + (b.gearAcc || 0);
    }
    function crit(b, w) {
      var r = 5, d = 20, s = b.skills;
      if (s[1000002]) r += lvOf(sk(1000002), "cr", s[1000002]);
      if (s[3000000] && (w === "Bow" || w === "Crossbow")) { r += lvOf(sk(3000000), "cr", s[3000000]); d += lvOf(sk(3000000), "cd", s[3000000]); }
      if (s[3100000] && w === "Bow") r += lvOf(sk(3100000), "x", s[3100000]);
      if (s[3200000] && w === "Crossbow") d += lvOf(sk(3200000), "x", s[3200000]);
      if (s[1200001] && (w === "1H Blunt" || w === "2H Blunt")) d += lvOf(sk(1200001), "x", s[1200001]);
      if (s[4100001] && w === "Claw") { r += lvOf(sk(4100001), "cr", s[4100001]); d += lvOf(sk(4100001), "cd", s[4100001]); }
      if (s[4200000] && w === "Dagger") r += lvOf(sk(4200000), "x", s[4200000]);
      return { rate: Math.min(100, r) / 100, dmg: d / 100 };
    }
    function masteryLv(b, w) { var ids = MASTERY[w] || []; for (var i = 0; i < ids.length; i++) if (b.skills[ids[i]]) return lvOf(sk(ids[i]), "ms", b.skills[ids[i]]); return 0; }
    function tier(b, w, g) { var t = g.spd || 6; (BOOSTER[w] || []).forEach(function (id) { if (b.skills[id]) t -= 2; }); return t; }

    // every attack this build can use at its level with the weapon it holds then
    // all: with the other weapons in its bag as well (b.bag)
    function attacks(b, all) {
      var L = b.lv, w = weaponAt(b, L), g = (b.gear || {})[w] || {}, out = [], fam = (JOBS[b.job] || JOBS.Beginner).fam;
      Object.keys(b.skills).forEach(function (id) {
        var A = ATTACKS[id], s = sk(id), lv = b.skills[id]; if (!A || !s || !lv) return;
        if (A.w && A.w.indexOf(w) < 0) return;
        out.push(attack(b, id, lv, w, g));
      });
      if (fam !== "Magician") out.push(attack(b, "basic", 1, w, g));
      (all ? b.bag || [] : []).forEach(function (x) {
        Object.keys(b.skills).forEach(function (id) { var A = ATTACKS[id]; if (A && sk(id) && b.skills[id] && (!A.w || A.w.indexOf(x[0]) >= 0)) out.push(attack(b, id, b.skills[id], x[0], x[1])); });
        if (fam !== "Magician") out.push(attack(b, "basic", 1, x[0], x[1]));
      });
      return out.filter(Boolean);
    }
    function attack(b, id, lv, w, g) {
      var A = ATTACKS[id], s = sk(id) || { n: "Regular attack", lv: {} }, fam = (JOBS[b.job] || JOBS.Beginner).fam;
      var o = { id: id, name: A.name || s.n, lv: lv, kind: A.kind, el: s.el || "", w: w, weapon: g.name, ammo: g.ammo };
      var hits = lvOf(s, "h", lv) || 1, proj = lvOf(s, "b", lv) || 1;
      o.lines = hits * (proj > 1 ? proj : 1);   // damage lines per cast: Lucky Seven throws 2 stars
      o.targets = lvOf(s, "t", lv) || A.targets || 1;
      o.mp = id === "basic" ? 0 : lvOf(s, "mp", lv) || 0;   // MP a cast, hit or miss
      // stars or arrows a cast, less those Claw Mastery gives back
      o.shots = RANGED[w] ? proj * (1 - (w === "Claw" && b.skills[4100000] ? (lvOf(sk(4100000), "p", b.skills[4100000]) || 0) / 100 : 0)) : 0; o.shotCost = g.ammoCost || 0;
      if (A.kind === "p") {
        var P, Sec;
        if (w === "Claw" || w === "Dagger") { P = b.luk; Sec = b.str + b.dex; }
        else if (w === "Bow" || w === "Crossbow") { P = b.dex; Sec = b.str; }
        else { P = b.str; Sec = b.dex; }
        var M = A.mult || (RANGED[w] ? RANGED[w] : WMULT[w] ? (A.stab ? WMULT[w][1] : 0.6 * WMULT[w][0] + 0.4 * WMULT[w][1]) : 1.0);
        var mf = A.mf != null ? A.mf : (masteryLv(b, w) / 10 + 0.1) * 0.7;
        var ap = w === "Claw" && b.skills[4100000] ? lvOf(sk(4100000), "x", b.skills[4100000]) : 0;
        var watk = (g.watk || 0) + (g.scroll || 0) + (RANGED[w] ? g.ammoAtk || 0 : 0);
        var S = (id === "basic" ? 100 : lvOf(s, "d", lv)) / 100;
        o.max = S * watk * (1.0 + (P * M + Sec) / 100 + ap / 50);
        o.min = S * watk * (0.8 + (P * mf * M + Sec) / 100 + ap / 50);
        o.avg = S * watk * (0.9 + (P * (mf + 1) / 2 * M + Sec) / 100 + ap / 50);
        // the stat-window range the player typed: scale the model to it, keeping the skill % and weapon mix
        if (b.range && b.range[1] > 0 && b.rangeW === w) {
          var bMax = watk * (1.0 + (P * M + Sec) / 100 + ap / 50), k = b.range[1] / bMax;
          o.max *= k; o.avg *= k; o.min *= k; o.fromRange = true;
        }
        var c = crit(b, w); o.crit = c; o.avgHit = o.avg * (1 + c.rate * c.dmg);
        var fr = A.frames ? FRAMES[A.frames] : w === "Bow" ? FRAMES.shoot1 : w === "Crossbow" ? FRAMES.shoot2 : (A.stab ? FRAMES.stabO : FRAMES.swing);
        if (!A.frames && !A.stab && WMULT[w] && w !== "Wand" && w !== "Staff") { var st = /2H|Spear|Polearm/.test(w) ? FRAMES.stabT : FRAMES.stabO; o.ms = Math.round(0.6 * actionMs(FRAMES.swing, tier(b, w, g)) + 0.4 * actionMs(st, tier(b, w, g))); }
        else o.ms = actionMs(fr, tier(b, w, g));
        if (A.cd) o.ms = Math.max(o.ms, A.cd * 1000);
        o.def = "wdef";
      } else {
        var MT = Math.floor(b.int / 2) + (b.matk != null ? b.matk : g.matk || 0), msl = lvOf(s, "ms", lv), mfm = (msl / 10 + 0.1) * 0.7;
        if (A.kind === "heal") {
          // Heal on undead (Classic model, unconfirmed): average roll, one monster plus you
          var x = lvOf(s, "x", lv) / 100, pool = ((b.int * 0.65 + b.luk) / 1000 + 2.5) * MT * x;
          o.avg = pool * 1.5 / 2 / 1.5; o.max = o.avg * 1.3; o.min = o.avg * 0.4; o.undeadOnly = true; o.el = "Holy"; o.unconfirmed = true;
        } else {
          var Sm = lvOf(s, "m", lv) / 100;
          o.max = Sm * MT * (1 + b.int / 125); o.min = Sm * MT * (1 + b.int * mfm / 125); o.avg = (o.max + o.min) / 2;
        }
        if (b.range && b.range[1] > 0 && b.rangeW === "magic") { var k2 = b.range[1] / (MT * (1 + b.int / 125)); o.max *= k2; o.avg *= k2; o.min *= k2; o.fromRange = true; }
        o.crit = { rate: 0.05, dmg: 0.2 }; o.avgHit = o.avg * 1.01;
        o.ms = A.kind === "heal" ? actionMs(FRAMES.alert2, 6) : actionMs(FRAMES.swing, 6);   // spells cast at a fixed speed
        o.def = "mdef";
      }
      return o;
    }

    // ---------------------------------------------------------------- against one monster
    // element: the monster's game-file code (F3 = weak to fire, 2 = resists, 1 = immune), or the wiki's weak/resist names
    function elemMult(mob, el) {
      if (!el) return 1;
      var code = mob.elem || "", L = { Fire: "F", Ice: "I", Lightning: "L", Poison: "S", Holy: "H" }[el], m = code.match(new RegExp(L + "(\\d)"));
      if (m) return m[1] === "1" ? 0 : m[1] === "2" ? 0.75 : m[1] === "3" ? 1.25 : 1;
      if (el === "Holy" && mob.undead) return 1.25;
      if ((mob.immune || "").indexOf(el) >= 0) return 0;
      if ((mob.weak || "").indexOf(el) >= 0) return 1.25;
      if ((mob.resist || "").indexOf(el) >= 0) return 0.75;
      return 1;
    }
    function gapMult(mob, L) { var g = mob.lv - L; return g >= 10 ? 1 / (1 + g * 0.05) : g > 0 ? 1 / (1 + g * g * 0.005) : 1; }
    function hitChance(a, L, mob, kind) {
      var G = Math.max(0, mob.lv - L), A = a * 100 / (10 * G + 255), av = mob.eva || 0, D = A - av;
      if (!av || D >= 25 + G * (L / 2 + 15)) return 1;
      var f = 0.15 + 0.2 / (1 + Math.exp(D / 12)), q = av / A;
      return q <= 1 - f ? 1 : q >= 1 + f ? 0 : (1 + f - q) / (2 * f);
    }
    function accNeeded(L, mob) { for (var a = 1; a < 500; a++) if (hitChance(a, L, mob) >= 1) return a; return 500; }
    // how likely n damage lines of an attack add up to at least x, before defense: every line rolls evenly from min to max
    // and crits on its own. One line is exact; up to ROLLN lines are added up on a grid once for each attack; more than
    // that follow the bell curve. tests/training-sum.cjs compares it with rolled dice.
    var ROLLN = 12, GRID = 120, rolls = {};
    function rollSums(o) {
      var key = [o.min, o.max, o.crit.rate, o.crit.dmg].join("|"); if (rolls[key]) return rolls[key];
      var top = o.max * (1 + o.crit.dmg), st = top / GRID, one = [], out = [], k, n, i, j;
      // mass of one line in each step of the grid, kept at the step's middle
      function upTo(x) { function u(m) { var a = o.min * m, z = o.max * m; return x <= a ? 0 : x >= z ? 1 : (x - a) / (z - a); } return (1 - o.crit.rate) * u(1) + o.crit.rate * u(1 + o.crit.dmg); }
      for (k = 0; k < GRID; k++) one.push(upTo((k + 1) * st) - upTo(k * st));
      out[1] = one;
      for (n = 2; n <= ROLLN; n++) { var a = out[n - 1], c = []; for (i = 0; i < n * (GRID - 1) + 1; i++) c.push(0); for (i = 0; i < a.length; i++) if (a[i]) for (j = 0; j < GRID; j++) if (one[j]) c[i + j] += a[i] * one[j]; out[n] = c; }
      var tail = out.map(function (c) { var t = [], sum = 0; for (var q = c.length - 1; q >= 0; q--) { sum += c[q]; t[q] = Math.min(1, sum); } return t; });
      var m1 = (o.min + o.max) / 2, c1 = o.crit.rate, d1 = 1 + o.crit.dmg, sq = (o.min * o.min + o.min * o.max + o.max * o.max) / 3, mu = m1 * (1 - c1 + c1 * d1);
      return (rolls[key] = { tail: tail, st: st, top: top, upTo: upTo, mu: mu, sd: Math.sqrt(Math.max(1e-9, sq * (1 - c1 + c1 * d1 * d1) - mu * mu)) });
    }
    function sumReaches(o, n, x) {
      if (o.min * n >= x) return 1;
      if (o.max * (1 + o.crit.dmg) * n < x) return 0;
      var R = rollSums(o); if (n === 1) return 1 - R.upTo(x);
      if (n > ROLLN) { var z = (x - n * R.mu) / (R.sd * Math.sqrt(n)), t = 1 / (1 + 0.3275911 * Math.abs(z) / Math.SQRT2), e = (((((1.061405429 * t - 1.453152027) * t) + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * Math.exp(-z * z / 2) / 2; return z >= 0 ? e : 1 - e; }
      // n lines kept at n middles: the sum sits at (i + n / 2) steps
      var T = R.tail[n], at = x / R.st - n / 2 + 0.5, lo = Math.floor(at), f = at - lo; function g(i) { return i <= 0 ? 1 : i >= T.length ? 0 : T[i]; }
      return g(lo) * (1 - f) + g(lo + 1) * f;
    }
    // chance that one cast kills (misses not counted), and the casts that must land on average
    function castsToKill(o, k, hp) {
      var x = hp / k, n = 0, e = 0, one = 0, p = 0;
      while (p < 0.9999 && n < 400) { e += 1 - p; n++; p = sumReaches(o, n * o.lines, x); if (n === 1) one = p; }
      return { one: one, avg: e };
    }
    // one attack on one monster: damage that lands, casts to kill, seconds to kill
    function onMob(b, o, mob) {
      if (o.undeadOnly && !mob.undead) return null;
      var r = { atk: o, defMult: 100 / ((mob[o.def] || 0) + 100), gap: gapMult(mob, b.lv), el: elemMult(mob, o.el) };
      // Spear Mastery: a chance to ignore weapon defense entirely
      if (o.kind === "p" && o.w === "Spear" && b.skills[1300000]) { var gi = lvOf(sk(1300000), "p", b.skills[1300000]) / 100; var bare = gi, full = r.defMult; r.defMult = (1 - gi) * r.defMult + gi; }
      r.line = Math.max(1, o.avgHit * r.defMult * r.gap * r.el);
      r.lineMin = Math.max(1, o.min * r.defMult * r.gap * r.el); r.lineMax = Math.max(1, o.max * (1 + o.crit.dmg) * r.defMult * r.gap * r.el);
      if (r.el === 0) { r.line = 0; r.lineMin = 0; r.lineMax = 0; }
      r.hc = hitChance(acc(b), b.lv, mob, o.kind);
      r.perCast = r.line * o.lines;
      r.casts = r.perCast > 0 ? Math.ceil(mob.hp / r.perCast) : Infinity;
      // the real number of casts: low rolls need one more, lucky ones one less. one: one cast lands and kills
      var ck = isFinite(r.casts) ? r.casts > 60 ? { one: 0, avg: r.casts } : castsToKill(o, r.defMult * r.gap * r.el, mob.hp) : { one: 0, avg: Infinity };
      r.expCasts = ck.avg; r.one = (bare ? (1 - bare) * sumReaches(o, o.lines, mob.hp / (full * r.gap * r.el)) + bare * sumReaches(o, o.lines, mob.hp / (r.gap * r.el)) : ck.one) * r.hc;
      r.kill = r.hc > 0 && isFinite(r.casts) ? r.expCasts * o.ms / 1000 / r.hc : Infinity;
      return r;
    }
    // the attack that kills this monster fastest, single target
    function best(b, mob, cls, list) {
      var top = null;
      (list || attacks(b, true)).forEach(function (o) { if (cls && o.w !== cls) return; var r = onMob(b, o, mob); if (r && (!top || r.kill < top.kill)) top = r; });
      return top;
    }
    // the level a sindit's dagger and Savage Blow start killing faster than a claw and Lucky Seven, over monsters with less
    // and more HP than the usual one of that level
    function swapLevel() {
      function time(b, L) { var t = 0; [0.5, 0.7, 0.85, 1, 1.2, 1.5, 2].forEach(function (hp) { var m = usual(L, hp), r = best(b, m); t += r ? r.kill / Math.sqrt(hp) : 99; }); return t; }
      for (var L = 31; L <= 100; L++) { var c = typical("Bandit", L, "sindit", 999), d = typical("Bandit", L, "sindit", L); if (weaponAt(d, L) === "Dagger" && time(d, L) < time(c, L)) return L; }
      return 100;
    }

    // ---------------------------------------------------------------- an hour on one map
    // A player kills what pays and leaves the rest: the kinds of monster are taken in the order of the EXP they give for
    // their time, for as long as one more kind raises the EXP an hour, but never fewer than MIN_SHARE of the map's monsters. A kind counts only if the build lands HIT_BAR of its
    // attacks and kills one in KILL_BAR seconds. The map is ranked when no common monster (COMMON of its spawns or more)
    // fails that bar; rare ones that do are named (h.slow), because they stand in the way. Else h.fail names what fails.
    var HIT_BAR = 0.8, KILL_BAR = 8, BLOCK = 12, MIN_SHARE = 1 / 3, COMMON = 0.1;
    // Seconds from one kill to the next attack. base: reaching the next monster on a map players like. walk: that share of
    // the map simulator's walk, more when part of the map is left alone. low: added below level LOW_TO, all of it 15 levels
    // under. An estimate, for somebody who keeps hunting: no town trips, no breaks.
    var PACE = { base: 0.85, walk: 0.07, low: 1.06 }, LOW_TO = 30, TICK = 7.56, UP = 0.75, REACH = 0.8;
    // The share of a map's mesos that is picked up
    var PICKED = 0.82;
    // Our own players' runs (data/trainruns.json) move the pace only when there are at least MIN_RUNS of a kind: one run
    // says nothing about everybody else. A run's model.walk_s is this model's time between kills on its map (h.walk)
    var WALKCAL = { far: 1, near: 1 }, MIN_RUNS = 3;
    function calFromRuns(runs) {
      var cal = { far: [], near: [] }, mid = function (a) { a = a.slice().sort(function (x, y) { return x - y; }); return a.length >= MIN_RUNS ? a[Math.floor((a.length - 1) / 2)] : 0; };
      (runs || []).forEach(function (r) { var md = r.model || {}, k = r.per_hour && r.per_hour.kills; if (r.hunting && k > 0 && md.walk_s > 0 && md.kill_s >= 0) cal[r.ranged ? "far" : "near"].push((3600 / k - md.kill_s) / md.walk_s); });
      return setWalkCal({ far: mid(cal.far), near: mid(cal.near) });
    }
    function setWalkCal(c) { ["far", "near"].forEach(function (k) { var v = c && +c[k]; if (v > 0) WALKCAL[k] = Math.min(1.5, Math.max(0.5, v)); }); return WALKCAL; }
    // kills an hour when these kinds are hunted: in the map's mix, but never more of a kind than comes back in an hour
    function hunt(kept, all, walk, pace, sf, cal) {
      var n = 0; kept.forEach(function (r) { n += r.n; }); var gap = (pace + PACE.walk * walk * Math.sqrt(all / n)) * cal, left = kept.slice(), T = 3600, out = { kph: 0, eph: 0, gap: gap, capped: false, rows: [] };
      while (left.length && T > 0) {
        var m = 0, t = 0; left.forEach(function (r) { m += r.n; t += r.n * (r.r.kill + gap); }); var K = T * m / t, full = left.filter(function (r) { return K * r.n / m > r.back * sf; });
        (full.length ? full : left).forEach(function (r) { var k = full.length ? r.back * sf : K * r.n / m; k = Math.min(k, T / (r.r.kill + gap)); out.rows.push([r, k]); out.kph += k; out.eph += k * r.mob.exp; if (full.length) { T -= k * (r.r.kill + gap); out.capped = true; } });
        if (!full.length) break;
        left = left.filter(function (r) { return full.indexOf(r) < 0; });
      }
      return out;
    }
    // a sindit with both weapons hunts a map with the one that earns more there: thrown stars save walking
    function mapHour(b, m, mobs, memo) {
      memo = memo || {};   // one build's attacks and its best one on each monster, kept while many maps are worked out
      var w = weaponAt(b, b.lv), h = hourWith(b, m, mobs, w, memo), two = (b.bag || []).some(function (x) { return x[0] !== w; }) ? hourWith(b, m, mobs, "Claw", memo) : null;
      return two && two.kph && (!h.kph || (two.fit && !h.fit) || (two.fit === h.fit && two.eph > h.eph)) ? two : h;
    }
    function hourWith(b, m, mobs, cls, memo) {
      var list = memo.list || (memo.list = attacks(b, true)), known = memo[cls] || (memo[cls] = {});
      var rows = [], all = 0, sf = m.spawnf > 0 && m.spawnf < 1.5 ? m.spawnf : 1;
      (m.mobs || []).forEach(function (x) { var mb = mobs[x[0]]; if (!mb || mb.boss || !mb.hp) return; all += x[1]; rows.push({ name: x[0], n: x[1], mob: mb, r: known[x[0]] !== undefined ? known[x[0]] : (known[x[0]] = best(b, mb, cls, list)) }); });
      if (!all) return null;
      var good = [], n = 0;
      rows.forEach(function (row) {
        // what comes back in an hour: every TICK seconds to UP of the spawn points, or the kind's own timer
        var rt = m.respawn && typeof m.respawn === "object" ? m.respawn[row.name] : 0;
        row.back = (rt ? row.n * 3600 / Math.max(rt, TICK) : row.n * UP * 3600 / TICK) * REACH;
        row.ok = !!row.r && row.r.hc >= HIT_BAR && row.r.kill <= KILL_BAR; row.count = false; row.kph = 0;
        if (row.ok) { good.push(row); n += row.n; }
      });
      var bad = rows.filter(function (row) { return !row.ok; }), out = { rows: rows, all: all, fit: n / all >= MIN_SHARE && !bad.some(function (row) { return row.n / all >= COMMON; }), fail: [], slow: [] };
      if (!out.fit) { out.fail = bad; } else out.slow = bad;
      if (!n) return out;
      var main = null; good.forEach(function (row) { if (!main || row.n > main.n) main = row; });
      var a = main.r.atk, far = a.kind === "m" || a.kind === "heal" || /^(Bow|Crossbow|Claw)$/.test(a.w || "");
      // the simulator's walk (tools/trainsim.cjs, world.json m.walk = [melee, ranged] s) where it read the map, else shorter
      // on busy maps
      var walk = (m.walk && m.walk.length === 2 ? m.walk[far ? 1 : 0] : 0.8 + 12 / Math.sqrt(all * sf));
      var pace = PACE.base + PACE.low * Math.max(0, (LOW_TO - b.lv) / 15), top = null;
      good.sort(function (x, y) { return y.mob.exp / (y.r.kill + pace) - x.mob.exp / (x.r.kill + pace) || y.n - x.n || (x.name < y.name ? -1 : 1); });
      // up to ten kinds: every choice of them is tried; more: the best-paying first, one more at a time
      function trial(list) { var n1 = 0; list.forEach(function (row) { n1 += row.n; }); if (n1 < all * MIN_SHARE && list.length < good.length) return; var h = hunt(list, all, walk, pace, sf, WALKCAL[far ? "far" : "near"]); if (!top || h.eph > top.eph) top = h; }
      if (good.length <= 10) for (var c = 1; c < 1 << good.length; c++) trial(good.filter(function (row, i) { return c >> i & 1; }));
      else for (var k = 1; k <= good.length; k++) trial(good.slice(0, k));
      var ks = 0, cap = 0; top.rows.forEach(function (x) { x[0].count = true; x[0].kph = x[1]; ks += x[0].r.kill * x[1]; cap += x[0].back * sf; });
      out.left = good.filter(function (row) { return !row.count; });   // could be killed, but isn't worth the time
      out.kph = top.kph; out.eph = top.eph; out.exp = top.eph / top.kph; out.ks = ks / top.kph; out.walk = top.gap; out.walkSim = !!(m.walk && m.walk.length === 2); out.far = far; out.cap = cap; out.capped = top.capped; out.reach = n;
      return out;
    }

    // ---------------------------------------------------------------- the mesos of that hour
    // h: a map's hour. p: what the page knows: mesos(name, mob) and drops(name) a kill, touch(mob) = { dmg, hit } and how
    // often a kill costs a touch, hp and mp = mesos for one point of the cheapest potion (0 when no price is known).
    // Every line is whole mesos, and what is kept is what was picked up less the lines shown, at both ends of the range.
    function mapMoney(h, p) {
      var got = 0, drops = 0, hp = 0, mp = 0, ammo = 0, rep = 0;
      h.rows.forEach(function (x) {
        if (!x.kph) return; var m = p.mesos(x.name, x.mob), t = p.touch(x.mob), casts = x.kph * x.r.expCasts / x.r.hc, a = x.r.atk;
        got += x.kph * m.v * PICKED; if (m.rep) rep += x.kph; drops += x.kph * (p.drops ? p.drops(x.name) : 0);
        hp += x.kph * p.touches * t.hit * t.dmg; mp += casts * a.mp; ammo += casts * a.shots * a.shotCost;
      });
      var o = { mesos: Math.round(got), drops: Math.round(drops), hpUsed: hp, mpUsed: mp, hp: Math.round(hp * p.hp), mp: Math.round(mp * p.mp), ammo: Math.round(ammo), rep: rep / h.kph };
      o.cost = o.hp + o.mp + o.ammo; o.picked = o.mesos + o.drops; o.kept = o.picked - o.cost;
      return o;
    }

    // Maple Island, the starting island. In world.json one boat leaves it (Southperry to Lith Harbor, "boats"), no portal
    // or boat leads back, and every 1st job instructor stands on Victoria Island. So a character with a job has left for
    // good, and so has a Beginner who says so. Map ids: the island's are under 10,000,000 in the Classic World files
    // (1 to 1021 today); tests/maple-island.cjs fails if the region names and the ids ever disagree.
    function onMapleIsland(m) { return !!m && (m.region === "Maple Island" || (m.id > 0 && m.id < 10000000)); }
    // where this character can be: "island" (a Beginner who says they are still on Maple Island) or "left". Unknown counts
    // as left, so the island never shows up in normal progression by default; it has its own list (o.island === true).
    function islandState(b, o) {
      var fam = (JOBS[b.job] || JOBS.Beginner).fam;
      return fam === "Beginner" && o && o.island === true ? "island" : "left";
    }
    // every training map near the level, ranked by EXP an hour. Maps that fail the bar come back in "skip" with why.
    // Not training spots: towns, boss rooms and quest maps (a boss or a test monster spawns there).
    // o.island: true for a Beginner still on Maple Island (ranks only the island's maps, at any level), else the island's
    // maps never enter the ranking. The result says which it did (island) and how many island maps it left out (offIsland).
    function rankMaps(b, W, o) {
      o = o || {}; var L = b.lv, fit = [], skip = [], where = islandState(b, o), off = 0, memo = {};
      // maps no portal leads to are only reached through an NPC (party quest stages, quest rooms): not training spots
      if (!W.__inc) { W.__inc = {}; Object.keys(W.maps).forEach(function (p) { (W.maps[p].portals || []).forEach(function (x) { if (x[0] !== p) W.__inc[x[0]] = 1; }); }); }
      Object.keys(W.maps).forEach(function (pg) {
        var m = W.maps[pg]; if (m.type === "Town" || !m.mobs || !m.mobs.length || !W.__inc[pg]) return;
        // reachability comes before any EXP, meso or potion number: the island's maps for an island Beginner, none for anyone else
        var isl = onMapleIsland(m); if (isl !== (where === "island")) { if (isl) off++; return; }
        // our data shows no way out of some maps (the Subway Depots past the Kerning jump quests), yet players train there:
        // they are ranked and carry h.noExit, so a page can say it
        var noExit = !!m.portals && !m.portals.some(function (x) { return x[0] !== pg; });
        if (m.mobs.some(function (x) { var mb = W.mobs[x[0]]; return !mb || mb.boss || mb.lv >= 150 || !mb.hp; })) return;
        var n = 0, lv = 0; m.mobs.forEach(function (x) { var mb = W.mobs[x[0]]; n += x[1]; lv += mb.lv * x[1]; }); lv /= n;
        if (where !== "island" && (lv < L - (o.below || 40) || lv > L + (o.above || 10))) return;   // the island has only 15 maps: all of them
        var h = mapHour(b, m, W.mobs, memo); if (!h) return; h.pg = pg; h.m = m; h.lv = lv; h.noExit = noExit; h.under = lv < L - 15;   // under: far below the player, where the game may give less EXP (not confirmed)
       
        (h.fit ? fit : skip).push(h);
      });
      fit.sort(function (a, c) { return c.eph - a.eph; });
      // past the highest maps in the game, look further down rather than show nothing
      if (!fit.length && !o.below && where !== "island") return rankMaps(b, W, { below: 60, above: o.above, island: o.island });
      return { fit: fit, skip: skip, island: where, offIsland: off };
    }
    // a few words on why a map suits this build
    function why(h) {
      var main = null; h.rows.forEach(function (r) { if (r.ok && (!main || r.n > main.n)) main = r; });
      if (!main) return "";
      var r = main.r, a = r.atk.name + (r.casts === 1 ? " kills " + main.name + " in 1 cast" : ": " + r.casts + " casts per " + main.name);
      var el = r.el > 1 ? " · weak to " + r.atk.el.toLowerCase() : r.el < 1 && r.el > 0 ? " · resists " + r.atk.el.toLowerCase() : "";
      var slow = (h.slow || []).map(function (s) { return s.n + " " + s.name + " in the way (" + (s.r ? Math.round(s.r.hc * 100) : 0) + "% hit)"; }).join(", ");
      return a + el + (r.hc < 1 ? " · " + Math.round(r.hc * 100) + "% hit" : "") + " · " + h.all + " spawns" + (h.capped ? " · respawn-limited" : "") + (slow ? " · watch for " + slow : "");
    }

    return { calFromRuns: calFromRuns, setWalkCal: setWalkCal, WALKCAL: WALKCAL, PACE: PACE, PICKED: PICKED, mapMoney: mapMoney, sumReaches: sumReaches, BLOCK: BLOCK, JOBS: JOBS, BUILDS: BUILDS, buildTypes: buildTypes, isSwap: isSwap, baseType: baseType, jobName: jobName, typical: typical, mapHour: mapHour, rankMaps: rankMaps, onMapleIsland: onMapleIsland, islandState: islandState, why: why, HIT_BAR: HIT_BAR, KILL_BAR: KILL_BAR, HIT_BAR: HIT_BAR, KILL_BAR: KILL_BAR, typicalSkills: typicalSkills, acc: acc, attacks: attacks, onMob: onMob, best: best,
      hitChance: hitChance, accNeeded: accNeeded, elemMult: elemMult, gapMult: gapMult, actionMs: actionMs, FRAMES: FRAMES, weaponAt: weaponAt, swapLevel: swapLevel, skill: sk };
  }

  var API = { Engine: Engine, WMULT: WMULT, JOBS: JOBS, BUILDS: BUILDS, buildTypes: buildTypes, isSwap: isSwap, baseType: baseType, jobName: jobName, actionMs: actionMs, FRAMES: FRAMES };
  if (typeof module !== "undefined" && module.exports) module.exports = API; else root.ClassicDmg = API;
})(typeof window !== "undefined" ? window : this);
