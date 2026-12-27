// One item with a few hundred copies never stops the page (found on the live site, Dec 25 2026: working out Blue Sauna
// Robe's grades held the front page still while it loaded). Checked here, on made-up copies only:
//   1. the quicker search for "which scrolls fit this copy" gives the same answer as the plain one it replaced;
//   2. it does so with much less work;
//   3. an item's copies are read a few at a time, and its grades are worked out once all are read.
// Runs in node on the functions as they stand in assets/board.js. Run: node tests/item-freeze.cjs
const fs = require("fs"), path = require("path"), vm = require("vm");
const src = fs.readFileSync(process.env.BOARD || path.join(__dirname, "..", "assets/board.js"), "utf8");
let bad = 0; const ok = (n, c, note) => { if (!c) bad++; console.log((c ? "ok   " : "FAIL ") + n + (note ? " | " + note : "")); };
const fn = (name) => { const a = src.indexOf("\n  function " + name + "("); if (a < 0) return ""; const one = src.indexOf("\n", a + 1), line = src.slice(a, one); return /\}\s*(\/\/.*)?$/.test(line) ? line : src.slice(a, src.indexOf("\n  }\n", a) + 4); };
const stat = (re, what) => { const m = re.exec(src); if (!m) { ok("found in board.js: " + what, false); process.exit(1); } return m[1]; };
const SCROLLS = JSON.parse(stat(/\n  var SCROLLS = (\{.*?\});/, "the scroll table")), BSTATS = JSON.parse(stat(/BSTATS = (\[[^\]]*\])/, "the stat list"));
for (const f of ["scrollSplit", "scrollsPassed", "natRange", "slotsUsed", "ladRun", "ladRead"]) if (!fn(f)) ok("found in board.js: " + f, false);

const KINDS = Object.keys(SCROLLS), BASE = {}, clock = { t: 0 }, timers = [];
const box = { SCROLLS, BSTATS, Math, Object, Number, Set, JSON, subKind: (n) => n.split("#")[0], fullBase: (n) => ({ s: BASE[n] }), valSet: () => ({ STR: 1, DEX: 1, INT: 1, LUK: 1, ATT: 1, MATT: 1, HP: 1 }),
  performance: { now: () => clock.t }, setTimeout: (f) => timers.push(f), document: { documentElement: { classList: { contains: () => false } } }, console };
vm.createContext(box); vm.runInContext(["natRange", "slotsUsed", "scrollsPassed", "scrollSplit"].map(fn).join("\n"), box);

// the plain search, as it was: every sum of gains kept as a line of text
function plain(name, l) {
  const x = l.x, su = box.slotsUsed(name, l); if (su == null) return null;
  const up = box.scrollsPassed(name, l), lines = SCROLLS[box.subKind(name)] || [], b = BASE[name], r = (k) => box.natRange(b[k] || 0), tot = {}, vs = box.valSet(name), drop = [], badStats = [];
  let stats = BSTATS.filter((k) => x[k] != null); stats.forEach((k) => { tot[k] = x[k] - (b[k] || 0); });
  const pLo = up != null ? up : 0, pHi = up != null ? up : su, grades = [].concat(...lines.map((ln) => ln[1].map((g) => g[1])));
  stats = stats.filter((k) => {
    const steps = [...new Set(grades.map((g) => g[k] || 0))]; if (!steps.length) steps.push(0);
    let reach = new Set([0]), fits = false;
    for (let p = 0; p <= pHi && !fits; p++) { if (p >= pLo) reach.forEach((g) => { if (Math.abs(tot[k] - g) <= r(k)) fits = true; }); const nx = new Set(); reach.forEach((g) => steps.forEach((s) => { if (g + s <= tot[k] + r(k)) nx.add(g + s); })); reach = nx; }
    if (!fits) (vs[k] ? badStats : drop).push(k); return fits;
  });
  if (!stats.length) return drop.length || badStats.length ? { ok: !badStats.length, nat: {}, gain: {}, passed: null, su, drop, badStats } : null;
  const opts = {}; grades.forEach((g) => { const v = stats.map((k) => g[k] || 0); if (v.some(Boolean)) opts[v.join(",")] = v; });
  const ov = Object.values(opts), zero = ov.length < grades.length || !lines.length, cap = stats.map((k) => tot[k] + r(k)), nat = {}, gain = {}, pass = [99, -1];
  let any = false, cur = { [stats.map(() => 0).join(",")]: 1 };
  for (let p = 0; p <= pHi; p++) {
    if (p >= pLo) Object.keys(cur).forEach((key) => {
      const v = key.split(",").map(Number); if (stats.some((k, i) => Math.abs(tot[k] - v[i]) > r(k))) return;
      any = true; pass[0] = Math.min(pass[0], p); pass[1] = Math.max(pass[1], p);
      stats.forEach((k, i) => { const d = tot[k] - v[i]; nat[k] = nat[k] ? [Math.min(nat[k][0], d), Math.max(nat[k][1], d)] : [d, d]; gain[k] = gain[k] ? [Math.min(gain[k][0], v[i]), Math.max(gain[k][1], v[i])] : [v[i], v[i]]; });
    });
    if (p === pHi) break;
    const nx = {}; Object.keys(cur).forEach((key) => { const v = key.split(",").map(Number); if (zero) nx[key] = 1; ov.forEach((o) => { const w = v.map((a, i) => a + o[i]); if (!w.some((a, i) => a > cap[i])) nx[w.join(",")] = 1; }); });
    cur = nx; if (!Object.keys(cur).length) break;
  }
  return { ok: any && !badStats.length, nat, gain, passed: any ? pass : null, su, drop, badStats };
}

// it has to come to an end at all: ten passes on an overall, where counting a sum twice would take for ever
{ const name = "Overall#first"; BASE[name] = { SLOTS: 10, HP: 20, WDEF: 60 }; box.first = { x: { SLOTS: 0, HP: 20, WDEF: 60, STR: 14, DEX: 0 } }; let done = true;
  try { vm.runInContext('scrollSplit("' + name + '", first)', box, { timeout: 5000 }); } catch (e) { done = false; }
  ok("one copy is worked out within five seconds", done); if (!done) { console.log("stopped here: the rest would not end either"); process.exit(1); } }

let seed = 11; const rnd = (n) => { seed = (seed * 1103515245 + 12345) % 2147483648; return Math.floor(seed / 2147483648 * n); };
// 1. copies built the way the game builds them (a drop roll, then passed scrolls), some with a stat misread afterwards
let n = 0, fit = 0, unfit = 0, unread = 0, diff = [];
for (const kind of KINDS) for (let v = 0; v < 4; v++) {
  const name = kind + "#" + v, b = BASE[name] = { SLOTS: [5, 7, 10, 7][v] }; BSTATS.forEach((k) => { if (!rnd(3)) b[k] = 1 + rnd(k === "HP" || k === "MP" ? 60 : 40); });
  const grades = [].concat(...SCROLLS[kind].map((ln) => ln[1].map((g) => g[1])));
  for (let c = 0; c < 16; c++) {
    const x = {}; BSTATS.forEach((k) => { if (b[k]) x[k] = Math.max(0, b[k] + rnd(2 * box.natRange(b[k]) + 1) - box.natRange(b[k])); });
    const su = rnd(b.SLOTS + 1), up = rnd(su + 1); for (let i = 0; i < up; i++) { const g = grades[rnd(grades.length)]; Object.keys(g).forEach((k) => { x[k] = (x[k] || 0) + g[k]; }); }
    x.SLOTS = b.SLOTS - su; if (rnd(3)) x.UP = up;
    const read = Object.keys(x).filter((k) => BSTATS.includes(k)); if (!rnd(4) && read.length) x[read[rnd(read.length)]] += 1 + rnd(30); if (!rnd(5) && read.length) delete x[read[rnd(read.length)]];
    const a = plain(name, { x }), z = box.scrollSplit(name, { x }); n++; if (!a) unread++; else if (a.ok) fit++; else unfit++;
    if (JSON.stringify(a) !== JSON.stringify(z)) diff.push(name + " " + JSON.stringify(x));
  }
}
ok("the quicker search answers the same as the plain one", !diff.length, n + " copies, " + diff.length + " differ" + (diff[0] ? ", first " + diff[0] : ""));
ok("the made-up copies hold both kinds, those that fit and misreads", fit > 300 && unfit > 100, fit + " fit, " + unfit + " don't, " + unread + " with nothing to read");
// copies that show every stat, for every kind. (The page falls back to text when the sums no longer fit one number. No
// copy the game allows was found that gets there, so that fallback is not proven by this test.)
{ const off = []; for (const kind of KINDS) for (const up of [2, 3]) { const name = kind + "#many", b = BASE[name] = { SLOTS: up }, x = { SLOTS: 0, UP: up }, most = {};
    [].concat(...SCROLLS[kind].map((ln) => ln[1])).forEach((g) => Object.keys(g[1]).forEach((k) => { most[k] = Math.max(most[k] || 0, g[1][k]); }));
    BSTATS.forEach((k) => { b[k] = 60; x[k] = 60 + (most[k] || 0); }); if (JSON.stringify(plain(name, { x })) !== JSON.stringify(box.scrollSplit(name, { x }))) off.push(kind); }
  ok("copies with all " + BSTATS.length + " stats: the same answer", !off.length, off.length ? "differ: " + [...new Set(off)].join(", ") : KINDS.length + " kinds"); }

// 2. less work: an overall with 10 slots, scrolled on one stat, is what stopped the page
{ const name = "Overall#robe"; BASE[name] = { SLOTS: 10, HP: 20, MP: 20, WDEF: 60 };
  const copies = []; for (let k = 0; k < 24; k++) copies.push({ SLOTS: 0, UP: 8 + (k % 3), HP: 20, MP: 20, WDEF: 60, STR: 0, DEX: 0, INT: 0, LUK: 0, [["STR", "DEX", "INT", "LUK"][k % 4]]: 12 + (k % 8) });
  const time = (f) => { let best = 1e9; for (let r = 0; r < 4; r++) { const t = process.hrtime.bigint(); copies.forEach((x) => f(name, { x: Object.assign({}, x) })); best = Math.min(best, Number(process.hrtime.bigint() - t) / 1e6); } return best; };
  const a = time(plain), z = time(box.scrollSplit); ok("and takes at most 35% of its time", z < a * 0.35, Math.round(z / a * 100) + "%"); }

// 3. in turns: a clock that moves 1 ms for each copy read
{ const item = (name, k) => ({ item: name, equip: 1, buy: Array.from({ length: k >> 1 }, () => ({ x: { SLOTS: 3 } })), sales: Array.from({ length: k - (k >> 1) }, () => ({ x: { SLOTS: 3 } })) });
  const big = item("big", 300), small = item("small", 3), gone = item("gone", 50), plainItem = { item: "bare", equip: 1 }, reads = [], graded = []; big.buy.push({ x: null }, null, { x: { g: 2 } }, { chat: 1, x: {} });
  const D = { byName: { big, small, gone: item("gone", 50), bare: plainItem } }; let drawn = 0;
  Object.assign(box, { D, ENGINE: false, BUILDING: 0, LADQ: [gone, big, small, plainItem], LADQS: new Set([gone, big, small, plainItem]), LADQ_T: 1, LADQ_MOVED: false, LADI: null, LADN: 0, quietRender: () => { drawn++; },
    scrollSplit: (name, l) => { if (l.x.g != null) return null; clock.t += 1; reads.push(name); l.x._ss = { k: "", v: null }; return null; },
    ladderOf: (i) => { graded.push([i.item, [].concat(i.buy || [], i.sales || []).filter((l) => l && l.x && !l.chat && l.x.g == null && !l.x._ss).length]); return { top: { basis: "sold", mid: 5 } }; } });
  vm.runInContext(["ladRead", "ladRun"].map(fn).join("\n") + "\nthis.run = ladRun;", box);
  // one turn; one that never ends is stopped and named, or the whole test would stand still
  const turn = () => { box.__turn = timers.shift(); try { vm.runInContext("__turn()", box, { timeout: 5000 }); } catch (e) { ok("every turn comes to an end", false, e.message); console.log(bad + " failed"); process.exit(1); } };
  let turns = 0, most = 0; timers.length = 0; timers.push(box.run); while (timers.length && turns < 400) { const t = clock.t; turn(); most = Math.max(most, clock.t - t); turns++; }
  ok("no turn reads more than fits in it", most <= 13, "at most " + most + " copies in a turn, " + turns + " turns");
  ok("it comes to an end, with every item graded once", !timers.length && graded.map((g) => g[0]).join() === "big,small,bare", graded.map((g) => g[0]).join(", "));
  ok("each copy is read once, and before its item is graded", reads.length === 303 && graded.every((g) => !g[1]), reads.length + " reads");
  ok("an item that a newer board replaced is left alone", !reads.includes("gone"));
  ok("the list is drawn again once, at the end", drawn === 1, drawn + " times");
  // copies that leave no note behind (no slots read) take a moment as well: looked at again from the start in every turn,
  // forty of them would fill each turn and the item would never be done
  const bare = item("noNote", 40); let looks = 0; D.byName.noNote = bare; D.byName.big = big; Object.assign(box, { LADQ: [bare], LADQS: new Set([bare]), LADQ_T: 1, LADI: null, LADN: 0, scrollSplit: () => { clock.t += 1; looks++; return null; } }); graded.length = 0;
  turns = 0; timers.length = 0; timers.push(box.run); while (timers.length && turns < 400) { turn(); turns++; }
  ok("copies that leave no note are looked at once too, and the item is finished", !timers.length && looks === 40 && graded.length === 1, looks + " looks, " + turns + " turns");
  // the item is replaced while it is being read: the new one is read from its own start
  const one = item("swap", 40), two = item("swap", 40), seen = []; D.byName.swap = one; Object.assign(box, { LADQ: [one], LADQS: new Set([one]), LADQ_T: 1, LADI: null, LADN: 0, scrollSplit: (n, l) => { clock.t += 1; seen.push(two.buy.includes(l) || two.sales.includes(l) ? 2 : 1); l.x._ss = { k: "", v: null }; return null; } }); graded.length = 0;
  turns = 0; timers.length = 0; timers.push(box.run); while (timers.length && turns < 400) { turn(); if (++turns === 2) { D.byName.swap = two; box.LADQ.push(two); box.LADQS.add(two); } }
  ok("an item replaced while it is read: the new one is read from its start", !timers.length && seen.filter((x) => x === 2).length === 40 && seen.filter((x) => x === 1).length < 40 && graded.length === 1, seen.filter((x) => x === 1).length + " of the old, " + seen.filter((x) => x === 2).length + " of the new");
  // the same item again, with copies a newer scan added: they too are read a few at a time, before the item is graded
  const again = item("again", 40); reads.length = graded.length = 0; D.byName.again = again;
  Object.assign(box, { LADQ: [again], LADQS: new Set([again]), LADQ_T: 1, LADI: null, LADN: 0, scrollSplit: (n, l) => { clock.t += 1; reads.push(n); l.x._ss = { k: "", v: null }; return null; } });
  const all = () => { turns = 0; timers.length = 0; timers.push(box.run); while (timers.length && turns < 400) { turn(); turns++; } };
  all(); again.buy.push(...item("again", 60).buy); box.LADQ.push(again); box.LADQS.add(again); box.LADQ_T = 1; all();
  ok("an item that comes again with new copies has those read first", !timers.length && reads.length === 70 && graded.length === 2 && graded.every((g) => !g[1]), reads.length + " reads, " + graded.map((g) => g[1]).join(" and ") + " unread when graded");
  // while the list is being built beside the old one (buildBeside), the reading waits: the prices come first
  const late = item("late", 40); reads.length = graded.length = 0; D.byName.late = late; Object.assign(box, { LADQ: [late], LADQS: new Set([late]), LADQ_T: 1, BUILDING: 7 }); timers.length = 0; timers.push(box.run); for (let k = 0; k < 5 && timers.length; k++) turn();
  const held = reads.length; box.BUILDING = 0; for (let k = 0; k < 50 && timers.length; k++) turn();
  ok("nothing is read while the rows are on their way, all of it after", held === 0 && reads.length === 40 && graded.length === 1, held + " and " + reads.length + " reads"); }
console.log(bad ? bad + " failed" : "all passed"); process.exit(bad ? 1 : 0);
