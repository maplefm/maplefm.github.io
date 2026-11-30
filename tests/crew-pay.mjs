// Crew Pay math (worker/src/crew.js): hand-worked cases, then the 10,000-scanner simulation from Part D.6 of
// claude/referral-prompt-2026-11-30.md, checked against a second, separately written version of the rules.
// Run: node tests/crew-pay.mjs
import { CREW_DEFAULTS, crewShares, unlockDepth, levelsBelow, lineOf } from "../worker/src/crew.js";
const log = []; const ok = (n, c, x) => log.push((c ? "ok   " : "FAIL ") + n + (c ? "" : " | " + String(JSON.stringify(x)).slice(0, 300)));
// S: the full rule set (width unlocks depth, every level) so every switch is tested; L: what launches (2 levels)
const S = Object.assign({}, CREW_DEFAULTS, { on: true, legs: true, depth: null }), L = Object.assign({}, CREW_DEFAULTS, { on: true });
const N = (o) => Object.assign({ up: null, usd: 0, active: true, earns: true, counted: true, link: "ok" }, o);
const near = (a, b) => Math.abs((a || 0) - (b || 0)) < 1e-9;

// 1. a thin chain: A <- B <- C <- D, only D scans pay. Each person above has one active leg, so earns 2 levels.
let t = new Map([["A", N({})], ["B", N({ up: "A" })], ["C", N({ up: "B" })], ["D", N({ up: "C", usd: 100 })]]);
let r = crewShares(t, S);
ok("next active person above earns 10%", near(r.crew.get("C"), 10));
ok("the one after earns 5%", near(r.crew.get("B"), 5));
ok("one active recruit unlocks 2 levels only: a thin chain pays nothing at level 3", !r.crew.get("A") && r.depth.get("A") === 2);
ok("leg unlocks: 1, 2, 3 and 4+ recruits unlock 2, 4, 6 and all levels", unlockDepth(0) === 0 && unlockDepth(1) === 2 && unlockDepth(2) === 4 && unlockDepth(3) === 6 && unlockDepth(4) === Infinity && unlockDepth(9) === Infinity);

// 2. compression: an inactive person is skipped and doesn't use a level
t = new Map([["A", N({})], ["X", N({ up: "A", usd: 0 })], ["B", N({ up: "A", active: false })], ["C", N({ up: "B" })], ["D", N({ up: "C", usd: 100 })]]);
r = crewShares(t, S);
ok("compression: the inactive person earns nothing", !r.crew.get("B"));
ok("compression: their share moves up to the next active person at the same level", near(r.crew.get("A"), 5) && near(r.crew.get("C"), 10));

// 3. the owner and the Partner use up a level but never earn
t = new Map([["A", N({})], ["P", N({ up: "A", earns: false })], ["Q", N({ up: "A" })], ["C", N({ up: "P", usd: 100 })]]);
r = crewShares(t, S);
ok("Partner and owner never earn", !r.crew.get("P"));
ok("the level above them still earns its own share, not theirs", near(r.crew.get("A"), 5));

// 4. links: nothing crosses a flagged link; a held link sends everything crossing it to a bucket
t = new Map([["A", N({})], ["Q", N({ up: "A" })], ["B", N({ up: "A" })], ["C", N({ up: "B", link: "flagged", usd: 100 })]]);
r = crewShares(t, S);
ok("flagged: nothing paid across it", !r.crew.get("B") && !r.crew.get("A") && r.held.size === 0);
t.get("C").link = "held"; r = crewShares(t, S);
ok("held: nothing paid now, all of it waits in buckets", !r.crew.get("B") && !r.crew.get("A") && near(r.held.get("B|C"), 10) && near(r.held.get("A|C"), 5), [...r.held]);
ok("held recruits don't count as legs for pay now (only for what's held)", !r.legs.get("B"));
t = new Map([["A", N({})], ["B", N({ up: "A", counted: false, usd: 100 })]]);
ok("a recruit counts only after 3 scanning days (not counted: no shares, no leg)", !crewShares(t, S).crew.get("A") && !crewShares(t, S).legs.get("A"));

// 5. loops can't hang or pay twice
t = new Map([["A", N({ up: "B", usd: 100 })], ["B", N({ up: "A", usd: 100 })]]);
r = crewShares(t, S);
ok("a loop in bad data ends and pays each person once per payer", near(r.crew.get("A"), 10) && near(r.crew.get("B"), 10));

// 6. the switches, each on and off
const wide = () => { const m = new Map([["A", N({ usd: 1 })]]); for (let k = 0; k < 6; k++) m.set("k" + k, N({ up: "A", usd: 100 })); return m; };
ok("switches off: 6 recruits at 100 pay 60", near(crewShares(wide(), S).crew.get("A"), 60));
ok("weekly most on", near(crewShares(wide(), Object.assign({}, S, { weeklyMost: 25 })).crew.get("A"), 25));
ok("match cap on (2 times own pay)", near(crewShares(wide(), Object.assign({}, S, { match: 2 })).crew.get("A"), 2));
ok("budget share on (5% of base)", near(crewShares(wide(), Object.assign({}, S, { budgetShare: 0.05 })).crew.get("A"), 0.05 * 601));
t = new Map([["A", N({})], ["a2", N({ up: "A" })], ["B", N({ up: "A" })], ["C", N({ up: "B" })], ["D", N({ up: "C", usd: 100 })]]);
ok("depth limit on", !crewShares(t, Object.assign({}, S, { depth: 1 })).crew.get("B") && near(crewShares(t, S).crew.get("B"), 5));
ok("levels below: people and active on each level", JSON.stringify(levelsBelow(t, "A")) === JSON.stringify([{ people: 2, active: 2 }, { people: 1, active: 1 }, { people: 1, active: 1 }]) && lineOf(t, "D").join() === "C,B,A");

// 6b. what launches: 10% and 5%, no width rule, two levels only
t = new Map([["A", N({})], ["B", N({ up: "A" })], ["C", N({ up: "B" })], ["D", N({ up: "C", usd: 100 })]]);
r = crewShares(t, L);
ok("launch: 10% to the person above, 5% to the next, nothing deeper", near(r.crew.get("C"), 10) && near(r.crew.get("B"), 5) && !r.crew.get("A"));
t = new Map([["A", N({})], ["B", N({ up: "A", usd: 100 })]]);
ok("launch: one recruit is enough, no width rule", near(crewShares(t, L).crew.get("A"), 10));
t.get("A").active = false;
ok("launch: you still have to be active yourself", !crewShares(t, L).crew.get("A"));
ok("launch defaults: 2 levels, width rule off, $50 crew slice, off until switched on", L.depth === 2 && L.legs === false && CREW_DEFAULTS.slice === 50 && CREW_DEFAULTS.on === false);

// 7. the simulation: 10,000 made-up scanners, four kinds of crew, 6 weeks
let seed = 20261130; const rnd = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648);
const pick = (a) => a[Math.floor(rnd() * a.length)];
function forest(n) {
  const ids = [], m = new Map();
  for (let i = 0; i < n; i++) {
    const id = "s" + String(i).padStart(5, "0"); let up = null;
    if (i < 250) up = i % 50 ? ids[i - 1] : null;                                    // 5 chains 50 deep
    else if (rnd() < 0.9) {
      const kind = rnd();
      if (kind < 0.25) up = ids[ids.length - 1];                                     // thin chains, up to 50 deep
      else if (kind < 0.55) up = ids[Math.floor(rnd() * Math.min(ids.length, 50))];  // a few very wide crews
      else up = pick(ids);                                                           // random trees
      if (lineOf(m, up).length >= 49) up = null;
    }
    ids.push(id); m.set(id, { up, world: rnd() < 0.3 ? "Zenith" : "Windia" });
  }
  // alt rings: 2% of links flagged; 8% of links new (held); 3 owner or Partner accounts; 1% removed (crew moves up)
  for (const id of ids) { const x = m.get(id); x.link = !x.up ? "ok" : rnd() < 0.02 ? "flagged" : rnd() < 0.08 ? "held" : "ok"; x.earns = true; }
  for (let k = 0; k < 3; k++) m.get(pick(ids)).earns = false;
  for (const id of ids) if (rnd() < 0.01) { const up = m.get(id).up; for (const [, y] of m) if (y.up === id) y.up = up; m.delete(id); }
  return m;
}
function week(m) {
  for (const [, x] of m) {
    const scans = rnd() < 0.35 ? 0 : Math.floor(rnd() * rnd() * 30000);   // many quiet, a few very busy
    x.credits = scans; x.active = scans >= 500; x.counted = rnd() < 0.85; x.usd = Math.min(25, scans / 100 * 0.25);
  }
  return m;
}
// the rules written a second way, from the earner's side: for each earner, walk every payer below them
function reference(m, s) {
  const kids = new Map(); for (const [id, x] of m) if (x.up != null && m.has(x.up)) { if (!kids.has(x.up)) kids.set(x.up, []); kids.get(x.up).push(id); }
  const legs = new Map(), legsH = new Map();
  for (const [, x] of m) if (x.up != null && m.has(x.up) && x.active && x.counted) { if (x.link === "ok") legs.set(x.up, (legs.get(x.up) || 0) + 1); if (x.link !== "flagged") legsH.set(x.up, (legsH.get(x.up) || 0) + 1); }
  const crew = new Map(), held = new Map();
  for (const [e, E] of m) {
    if (!(E.active && E.earns !== false)) continue;
    const cap = (d) => Math.min(d, s.depth == null ? Infinity : s.depth);
    const depth = cap(s.legs === false ? Infinity : unlockDepth(legs.get(e) || 0)), depthH = cap(s.legs === false ? Infinity : unlockDepth(legsH.get(e) || 0));
    // depth-first down from e; lvl = active-or-non-earning people passed between payer and e, worked out on the way back
    const stack = (kids.get(e) || []).map((k) => [k, [k]]);
    while (stack.length) {
      const [id, path] = stack.pop(), x = m.get(id);   // path: e's child ... id
      if (x.usd > 0 && x.counted) {
        let lvl = 1, blocked = false, holdAt = null;
        for (let i = path.length - 1; i >= 0; i--) {
          const cur = m.get(path[i]);
          if (cur.link === "flagged") { blocked = true; break; }
          if (cur.link === "held" && holdAt == null) holdAt = path[i];
          if (i > 0) { const above = m.get(path[i - 1]); if (above.active || above.earns === false) lvl += 1; }
        }
        if (!blocked && lvl <= (holdAt == null ? depth : depthH)) { const amt = s.first / 2 ** (lvl - 1) * x.usd; if (holdAt == null) crew.set(e, (crew.get(e) || 0) + amt); else held.set(e + "|" + holdAt, (held.get(e + "|" + holdAt) || 0) + amt); }
      }
      for (const k of kids.get(id) || []) stack.push([k, path.concat(k)]);
    }
  }
  return { crew, held };
}
const shuffled = (m) => { const a = [...m.entries()]; for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return new Map(a); };
const F = forest(10000); let worst = 0, mismatch = 0, heldBad = 0, orderBad = 0, mesoBad = 0, maxDeep = 0, weeksRun = 0;
let worstL = 0;
for (let w = 0; w < 6; w++) {
  week(F); weeksRun++;
  for (const RS of [L, S]) {
  const a = crewShares(F, RS), ref = reference(F, RS), b = crewShares(shuffled(F), RS);
  const base = [...F.values()].reduce((t, x) => t + x.usd, 0), crew = [...a.crew.values()].reduce((t, v) => t + v, 0), hold = [...a.held.values()].reduce((t, v) => t + v, 0);
  if (RS === L) worstL = Math.max(worstL, (crew + hold) / base); else worst = Math.max(worst, (crew + hold) / base);
  for (const id of new Set([...a.crew.keys(), ...ref.crew.keys()])) if (!near(a.crew.get(id), ref.crew.get(id))) { mismatch++; if (process.env.DBG) console.log("crew", id, a.crew.get(id), ref.crew.get(id)); }
  for (const k of new Set([...a.held.keys(), ...ref.held.keys()])) if (!near(a.held.get(k), ref.held.get(k))) { mismatch++; if (process.env.DBG) console.log("held", k, a.held.get(k), ref.held.get(k)); }
  for (const [id] of a.crew) if (!F.get(id).active || F.get(id).earns === false) heldBad++;
  if (JSON.stringify([...a.crew].sort()) !== JSON.stringify([...b.crew].sort()) || JSON.stringify([...a.held].sort()) !== JSON.stringify([...b.held].sort())) orderBad++;
  // mesos: each share rounds down, so what's paid never passes the math
  for (const rate of [31818, 43333]) { const paid = [...a.crew.values()].reduce((t, v) => t + Math.floor(v * rate), 0); if (paid > Math.floor(crew * rate)) mesoBad++; }
  }
  for (const id of F.keys()) maxDeep = Math.max(maxDeep, lineOf(F, id).length);
}
ok(`simulation: ${F.size} scanners, ${weeksRun} weeks, lines up to ${maxDeep + 1} deep`, F.size > 9800 && maxDeep >= 40, { n: F.size, maxDeep });
ok(`simulation, every level: crew pay at most ${(worst * 100).toFixed(1)}% of base pay, under 20%`, worst < 0.2, worst);
ok(`simulation, launch rules: crew pay at most ${(worstL * 100).toFixed(1)}% of base pay, never over 15%`, worstL <= 0.15 + 1e-12, worstL);
ok("simulation: matches the rules written a second way, to the fraction", mismatch === 0, mismatch);
ok("simulation: only active people who can earn are paid", heldBad === 0, heldBad);
ok("simulation: the same answer in any order", orderBad === 0, orderBad);
ok("simulation: rounding only ever rounds down", mesoBad === 0, mesoBad);
// the proof behind the 20%: shares from one payer sum to at most 10% + 5% + ... < 20%
let geo = 0; for (let k = 0; k < 200; k++) geo += S.first / 2 ** k;
ok("the share series stays under 20% of a scanner's pay however deep", geo < 0.2 + 1e-12 && geo > 0.1999, geo);
console.log(log.join("\n")); process.exit(log.some((l) => l.startsWith("FAIL")) ? 1 : 0);
