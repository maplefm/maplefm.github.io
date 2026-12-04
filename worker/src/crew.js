// Crew Pay (Nov 30 2026; claude/referral-prompt-2026-11-30.md). Pure math, no I/O, so the Worker's payday, the tests
// and the 10,000-scanner simulation all run the same code.
//
// Each crew member's base pay that week (dollar terms, before the weekly pool) pays shares up their line: the next
// active person above earns 10%, the next 5% (depth 2, the owner's call after the outside review; deeper levels would keep
// halving). Inactive people are skipped (compression) and don't use up a level. Width unlocking depth (1 active
// recruit earns 2 levels, 2 earn 4, 3 earn 6, 4+ all) is kept as a switch, off.
// The owner and the Partner use up their level but never earn (their share stays with the owner). A flagged link stops
// shares crossing it; a held link (under 2 weeks old) puts them in a hold bucket that pays once the link clears
// (worked out as if it had cleared, so held weeks are paid in full later, not lost).
// All shares from one scanner add up to less than 20% of their pay, so crew pay is under 20% of base pay at any size.

export const CREW_DEFAULTS = {
  on: false,              // Crew Pay pays only when on (pay.json crew.on); links are recorded either way
  from: "2026-12-07",     // first week crew pay can count
  first: 0.10,            // the share the next active person earns; each level after earns half the one before
  activeCredits: 500,     // your own credits that week to count as active
  holdDays: 14,           // a new link pays into a hold bucket for this long
  newDiscordDays: 7,      // a recruit whose Discord account was this new when they joined is flagged for the owner
  countDays: 3,           // a recruit counts (pays shares, is a leg) after this many separate scanning days
  slice: 50,              // crew pay's own weekly pool, in dollar terms (owner, Nov 30): what it doesn't use goes back to
                          // scanning pay; if crews earn more, crew pay alone is scaled down. Solos are never cut for crews.
  legs: false,            // width unlocks depth; off (owner, Nov 30): with 2 levels everyone active earns both
  // switches, all off now (null): set a number in pay.json crew with its own start date to turn one on
  weeklyMost: null,       // most crew pay one person earns in a week (dollar terms)
  match: null,            // crew pay at most this many times your own base pay
  budgetShare: null,      // all crew pay together at most this share of the week's base pay
  depth: 2,               // pay this many levels down: 10% and 5% (owner, Nov 30, after the outside review)
};
export function unlockDepth(legs) { return legs <= 0 ? 0 : legs === 1 ? 2 : legs === 2 ? 4 : legs === 3 ? 6 : Infinity; }

// nodes: Map id -> { up, usd, active, earns, counted, link } where
//   up: the id above (null at the top), usd: base pay this week (dollar terms, before the pool),
//   active: scanned the active line this week and is set up, earns: false for the owner and the Partner,
//   counted: set up and scanned on countDays separate days, link: "ok", "held" or "flagged" (this node's link up).
// Returns { crew: Map id -> usd earned now, held: Map "upline|child" -> usd held, legs: Map id -> active counted
// recruits, depth: Map id -> levels unlocked }. Deterministic: ids are walked in sorted order.
export function crewShares(nodes, s = CREW_DEFAULTS) {
  const ids = [...nodes.keys()].sort();
  const legs = new Map(), legsH = new Map(), crew = new Map(), held = new Map();
  for (const id of ids) {
    const n = nodes.get(id);
    if (n.up == null || !nodes.has(n.up) || !n.active || !n.counted) continue;
    if (n.link === "ok") legs.set(n.up, (legs.get(n.up) || 0) + 1);
    if (n.link === "ok" || n.link === "held") legsH.set(n.up, (legsH.get(n.up) || 0) + 1);
  }
  const cap = (d) => Math.min(d, s.depth == null ? Infinity : s.depth);
  const depthOf = (id) => cap(s.legs === false ? Infinity : unlockDepth(legs.get(id) || 0));
  // what's held is worked out as if the held links had cleared (held recruits count as legs), so the bucket holds
  // exactly what would have been paid: held weeks are paid later, not lost
  const depthH = (id) => cap(s.legs === false ? Infinity : unlockDepth(legsH.get(id) || 0));
  for (const id of ids) {
    const m = nodes.get(id);
    if (!(m.usd > 0) || !m.counted) continue;
    let share = s.first, k = 1, child = id, u = m.up, holdAt = null;
    const seen = new Set([id]);
    while (u != null && nodes.has(u) && !seen.has(u)) {
      seen.add(u);
      const link = nodes.get(child).link;
      if (link === "flagged") break;                       // nothing crosses a flagged link
      if (link === "held" && holdAt == null) holdAt = child; // everything crossing a held link waits on it
      const U = nodes.get(u);
      if (U.active || U.earns === false) {
        if (U.earns !== false && U.active && (holdAt == null ? depthOf(u) : depthH(u)) >= k) {
          const amt = share * m.usd;
          if (holdAt == null) crew.set(u, (crew.get(u) || 0) + amt);
          else { const key = u + "|" + holdAt; held.set(key, (held.get(key) || 0) + amt); }
        }
        share /= 2; k += 1;
      }
      child = u; u = U.up;
    }
  }
  // switches (off unless set): weekly most, match cap, total budget share
  for (const [id, v] of crew) {
    let x = v; const n = nodes.get(id);
    if (s.weeklyMost != null) x = Math.min(x, s.weeklyMost);
    if (s.match != null) x = Math.min(x, s.match * (n.usd || 0));
    crew.set(id, x);
  }
  if (s.budgetShare != null) {
    const base = ids.reduce((t, id) => t + (nodes.get(id).usd || 0), 0), tot = [...crew.values()].reduce((t, v) => t + v, 0), lim = s.budgetShare * base;
    if (tot > lim && tot > 0) for (const [id, v] of crew) crew.set(id, v * lim / tot);
  }
  const depth = new Map(); for (const id of ids) depth.set(id, depthOf(id));
  return { crew, held, legs, depth };
}

// the line above someone, for the loop check and for "levels" on the Crew tab
export function lineOf(nodes, id, max = 1000) { const out = []; let u = nodes.get(id) && nodes.get(id).up; const seen = new Set([id]); while (u != null && nodes.has(u) && !seen.has(u) && out.length < max) { out.push(u); seen.add(u); u = nodes.get(u).up; } return out; }
// how many people sit on each level below someone (level 1 = direct recruits)
export function levelsBelow(nodes, id) {
  const kids = new Map(); for (const [k, n] of nodes) if (n.up != null) { if (!kids.has(n.up)) kids.set(n.up, []); kids.get(n.up).push(k); }
  const out = []; let front = kids.get(id) || []; const seen = new Set([id]);
  while (front.length && out.length < 1000) { front = front.filter((x) => !seen.has(x)); front.forEach((x) => seen.add(x)); if (!front.length) break; out.push({ people: front.length, active: front.filter((x) => nodes.get(x).active).length }); front = front.flatMap((x) => kids.get(x) || []); }
  return out;
}
