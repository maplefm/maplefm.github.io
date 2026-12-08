// An unscrolled copy reading exactly 6 off base goes in the owner's morning stat report, once, and nowhere else
// (Dec 8 2026: he believes a 6 roll may exist; the board's limit stays 5 until he confirms one in game).
// Run: node tests/six-roll.mjs
import { auditSnapshot, statReport } from "../worker/src/statcheck.js";
const log = []; const ok = (n, c, note) => log.push((c ? "ok   " : "FAIL ") + n + (note ? " | " + note : ""));
const db = { "pan lid": { kind: "Equip Shield", base: { WDEF: 44, SLOTS: 7 } }, "work gloves": { kind: "Equip Glove", base: { WDEF: 2, SLOTS: 5 } }, "red viper": { kind: "Equip Weapon", base: { ATT: 62, SLOTS: 7 } } };
const rows = [
  ["Pan Lid", "Ann", 150000, "scanA", { WDEF: 50, SLOTS: 7, UP: 0 }],          // +6: listed
  ["Pan Lid", "Ann", 150000, "scanA", { WDEF: 50, SLOTS: 7, UP: 0 }],          // the same copy again: one line, 2 reads
  ["Pan Lid", "Bo", 90000, "scanB", { WDEF: 38, SLOTS: 7, UP: 0 }],            // -6: listed
  ["Pan Lid", "Cy", 200000, "scanA", { WDEF: 49, SLOTS: 7, UP: 0 }],           // +5: a normal roll
  ["Pan Lid", "Di", 300000, "scanA", { WDEF: 51, SLOTS: 7, UP: 0 }],           // +7: a misread, not a 6
  ["Pan Lid", "Ed", 400000, "scanA", { WDEF: 50, SLOTS: 6, UP: 1 }],           // scrolled: the 6 is scroll gain
  ["Work Gloves", "Fay", 5000, "scanA", { WDEF: 8, SLOTS: 5, UP: 0 }],         // base under 40: its limit isn't 5
  ["Red Viper", "Gus", 900000, "scanB", { ATT: 70, ATT_b: 64, SLOTS: 7, UP: 0 }],   // the popup's own base in brackets wins
];
const words = { i: [], s: [], who: [] }, cols = { i: [], s: [], who: [], p: [], x: [] };
const w = (k, v) => { let n = words[k].indexOf(v); if (n < 0) { words[k].push(v); n = words[k].length - 1; } return n + 1; };
rows.forEach((r) => { cols.i.push(w("i", r[0])); cols.s.push(w("s", r[1])); cols.p.push(r[2]); cols.who.push(w("who", r[3])); cols.x.push(r[4]); });
const snap = { n: rows.length, words, cols };
const rep = auditSnapshot(JSON.parse(JSON.stringify(snap)), db), six = rep.six.map((m) => m.item + " " + m.stat + " " + m.read + " " + m.seller + " x" + m.reads).sort();
ok("only the copies exactly 6 off a base of 40 or more", JSON.stringify(six) === JSON.stringify(["Pan Lid WDEF 38 Bo x1", "Pan Lid WDEF 50 Ann x2", "Red Viper ATT 70 Gus x1"]), JSON.stringify(six));
// the report: in the DM once, not again the next day
const kv = new Map([["snap:board", JSON.stringify(snap)]]);
const env = { ITEMDB_URL: "x", ACCOUNTS: { get: async (k, t) => { const v = kv.get(k); return v == null ? null : t === "json" ? JSON.parse(v) : v; }, put: async (k, v) => { kv.set(k, v); } } };
globalThis.fetch = async () => ({ ok: true, json: async () => ({ kinds: ["Equip Shield", "Equip Glove", "Equip Weapon"], items: [["Pan Lid", 0, 0, 0, 0, 0, 0, { WDEF: 44, SLOTS: 7 }], ["Work Gloves", 0, 0, 0, 0, 1, 0, { WDEF: 2, SLOTS: 5 }], ["Red Viper", 0, 0, 0, 0, 2, 0, { ATT: 62, SLOTS: 7 }]] }) });
let dm = ""; const r1 = await statReport(env, { force: true, dm: async (m) => { dm = m; return 1; } });
ok("the morning report lists them", r1.dm && /Unscrolled copies reading 6 off base/.test(dm) && /Pan Lid: WDEF 50, base 44 \(\+6\), seller Ann, 150,000 mesos, scanned by scanA, read 2 times/.test(dm) && /Pan Lid: WDEF 38, base 44 \(-6\), seller Bo/.test(dm) && /Red Viper: ATT 70, base 64 \(\+6\)/.test(dm), dm);
ok("no 5, no 7, no scrolled copy, no small base in it", !/seller (Cy|Di|Ed|Fay)/.test(dm));
dm = ""; const r2 = await statReport(env, { force: true, dm: async (m) => { dm = m; return 1; } });
ok("the same copies are not sent again", !r2.dm && dm === "", dm);
console.log(log.join("\n")); process.exit(log.some((l) => l.startsWith("FAIL")) ? 1 : 0);
