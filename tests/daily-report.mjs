// The owner's nightly scanner report (Dec 2 2026): what linked scanners produced today and this week, in credits and
// mesos, with the lines worth a look. Built from plain data so every number can be checked here.
import { dailyReport } from "../worker/src/earn.js";
let fails = 0; const ok = (n, c, x) => { console.log((c ? "ok   " : "FAIL ") + n + (c ? "" : " | " + JSON.stringify(x).slice(0, 500))); if (!c) fails++; };
const now = Math.floor(Date.parse("2026-12-03T03:55:00Z") / 1000);              // 10:55 PM Eastern, Dec 2
const H0 = Math.floor(Date.parse("2026-12-02T05:00:00Z") / 3600e3);             // midnight Eastern, in hours
const week = { start: "2026-11-30", end: "2026-12-06", current: true, math: { weekly_budget: 250, unlock_verified: 500 }, rows: [
  { name: "dunmore", tag: "b1b1", watchers: ["dunmore-b1b1", "dunmore-b2b2"], credits: 731.5, pays: 1.83, days: { "2026-11-30": 523, "2026-12-01": 206.5, "2026-12-02": 2 }, verified: 82, hovers: 316, hourset: [H0 + 9, H0 + 10, H0 - 30], unlocked: true, bar: 1689, flags: [], ghost: 0.03 },
  { name: "corvel", tag: "c1c1", watchers: ["corvel-c1c1"], credits: 1148.5, pays: 2.87, days: { "2026-11-30": 1148.5 }, verified: 100, hovers: 502, hourset: [H0 - 40], unlocked: true, bar: 3292, flags: [], ghost: 0 },
  { name: "Newbie", tag: "aaaa", watchers: ["Newbie-aaaa"], credits: 120, pays: 0, days: { "2026-12-02": 120 }, verified: 40, hovers: 10, hourset: [H0 + 20], unlocked: false, bar: 430, flags: ["same shop over and over"], ghost: 0.4 },
  { name: "Maya", tag: "0000", watchers: ["Maya-0000"], credits: 9000, pays: 0, owner: true, days: { "2026-12-02": 9000 }, verified: 900, hovers: 0, hourset: [H0 + 1] },
  { name: "Drifter", tag: "zzzz", watchers: ["Drifter-zzzz"], credits: 33, pays: 0, days: { "2026-12-02": 33 }, verified: 3, hovers: 0, hourset: [H0 + 2] }] };
const prev = { start: "2026-11-23", end: "2026-11-29", rows: [{ name: "corvel", tag: "c1c1", watchers: ["corvel-c1c1"], credits: 622, pays: 3.11, days: { "2026-11-29": 147 }, unlocked: true, bar: 2100 }] };
const all = [{ id: "1", watchers: [{ hid: "b2b2abcd", at: now - 3600 }, { hid: "f357abcd", at: now - 9e5 }] }, { id: "2", watchers: [{ hid: "c1c1abcd", at: now - 9e6 }] }, { id: "3", watchers: [{ hid: "aaaaabcd", at: now - 9e6 }] },
  { id: "9", watchers: [{ hid: "0000abcd", at: 1 }] }, { id: "4", watchers: [] }];
const claims = [{ acct: "2", ign: "Vanni", mesos: 98000, status: "claimed" }, { acct: "1", ign: "Smurpy", mesos: 150000, status: "open" }];
const e = dailyReport({ c: { weeks: [week, prev] }, all, rate: 31818, claims, crewUsd: new Map([["2", 0.5]]), adminIds: ["9"], now });
const P = Object.fromEntries(e._people.map((x) => [x.name, x])), F = Object.fromEntries(e.fields.map((f) => [f.name, f.value]));
ok("the day is Eastern: Dec 2", e._today === "2026-12-02" && /Dec 2/.test(e.title), e.title);
ok("the owner's own scans and unlinked scanners are not rows", !P.Maya && !P.Drifter && e._people.length === 3, Object.keys(P));
ok("dunmore: 2 credits today, 731.5 this week, mesos at the rate", P.dunmore.td === 2 && P.dunmore.wk === 731.5 && P.dunmore.mesos === Math.floor(1.83 * 31818), P.dunmore);
ok("today's mesos are today's share of the week's", P.dunmore.tdMesos === Math.round(P.dunmore.mesos * 2 / 731.5), P.dunmore.tdMesos);
ok("totals: 122 credits today, 2,000 this week", F["Credits today"] === "122" && F["Week so far"] === "2,000 credits", [F["Credits today"], F["Week so far"]]);
ok("2 of 3 scanners active today", F["Scanners active"] === "2 of 3", F["Scanners active"]);
ok("pool used is mesos owed over the weekly pool", F["Weekly pool used"] === (Math.round((P.dunmore.mesos + P.corvel.mesos) / (250 * 31818) * 1000) / 10) + "%", F["Weekly pool used"]);
const L = F["Worth a look"] || "";
ok("gone quiet: corvel, 2 days is not yet 3", !/corvel\*\* has not scanned/.test(L), L);
ok("a scanner linked today is named", /dunmore\*\* linked a scanner today/.test(L), L);
ok("close to the unlock: 70 credits to go", /Newbie\*\* is 70 credits from unlocking pay \(430 of 500\)/.test(L), L);
ok("a flag shows in the scanner's own words", /Newbie\*\* is flagged: same shop over and over/.test(L), L);
ok("unlinked scanners are counted, never paid", /1 scanner with no linked account earned 33 credits/.test(L) && /Drifter/.test(L), L);
ok("payday: who claimed, who has not, what this week owes, crew pay", /1 claimed and waiting on you \(98,000 mesos\)/.test(F.Payday) && /1 not claimed yet \(150,000 mesos, Smurpy\)/.test(F.Payday) && new RegExp(String(Math.floor(0.5 * 31818)).replace(/(\d)(\d{3})$/, "$1,$2") + " crew mesos").test(F.Payday), F.Payday);
ok("work behind it: sales, hovers, hours and mesos per sale", /dunmore\s+82\s+316\s+3/.test(F["The work behind it, this week"]) && /Paid per sale caught: \*\*/.test(F["The work behind it, this week"]), F["The work behind it, this week"]);
ok("coverage: 3 linked hours of 23 so far, with the quiet stretches", /on 3 of 23 hours today/.test(F.Coverage) && /12 AM to 9 AM/.test(F.Coverage), F.Coverage);
ok("the rate and what 100 credits pay", /1,000 NX : 31,818 mesos/.test(e.footer.text) && /100 credits pay 7,955 mesos/.test(e.footer.text), e.footer.text);
ok("every field fits Discord's limits", e.fields.every((f) => f.value.length <= 1024 && f.name.length <= 256) && e.fields.length <= 25);
// three days quiet does get a line
const e2 = dailyReport({ c: { weeks: [week, prev] }, all, rate: 31818, claims: [], crewUsd: new Map(), adminIds: ["9"], now: now + 86400 });
ok("three days without a scan: named with the day", /corvel\*\* has not scanned since Monday \(3 days\)/.test((e2.fields.find((f) => f.name === "Worth a look") || {}).value || ""), e2.fields.map((f) => f.name));
process.exit(fails ? 1 : 0);
