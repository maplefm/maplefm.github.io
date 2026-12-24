// Earn in mesos (Nov 30 2026): the Worker side on a fake KV and a real SQLite standing in for D1.
// Status and the three steps, the name off the status bar (3 separate hours, misreads dropped), one character per
// account, the made-for-you download, payday (rate, cap, rollover, setup, no account), only the owner claims,
// the 7-day expiry, Paid once, admin only, earnings hidden from anyone without logged scans, no bot message before
// the owner turns them on. Run: node tests/meso-worker.mjs
import { DatabaseSync } from "node:sqlite";
import fs from "fs";
import { MESO, hudSeen, earnRoute, earnInteraction, payday, rateNow, rateOf } from "../worker/src/earn.js";
const OWNER = new RegExp(["A", "dam"].join(""));   // the owner's first name, never in bot or page text
const log = []; const ok = (n, c, x) => log.push((c ? "ok   " : "FAIL ") + n + (c ? "" : " | " + String(JSON.stringify(x)).slice(0, 300)));

const sq = new DatabaseSync(":memory:");
const D1 = { prepare(sql) { const st = { args: [], bind(...a) { st.args = a.map((v) => v === undefined ? null : v); return st; }, run() { return { meta: { changes: Number(sq.prepare(sql).run(...st.args).changes) } }; }, all() { return { results: sq.prepare(sql).all(...st.args) }; }, first() { return sq.prepare(sql).get(...st.args) || null; } }; return st; },
  batch(arr) { for (const s of arr) s.run(); return []; } };
const kv = new Map();
const KV = { async get(k, t) { const v = kv.get(k); if (v == null) return null; return t === "json" || (t && t.type === "json") ? JSON.parse(v) : v; }, async put(k, v) { kv.set(k, String(v)); }, async delete(k) { kv.delete(k); },
  async list({ prefix }) { return { keys: [...kv.keys()].filter((k) => k.startsWith(prefix)).map((name) => ({ name })), list_complete: true }; } };
const env = { INBOX_DB: D1, ACCOUNTS: KV, SITE: "https://maplefm.gg", ARCHIVE_READ: "x", DISCORD_BOT_TOKEN: "t" };

// outside calls: the game's character lookup, the archive's credits.json, the download, Discord
const sent = []; let CREDITS = null, PAYJSON = null;
const zip = fs.readFileSync(new URL("../download/FMWatcher.zip", import.meta.url));
globalThis.fetch = async (u, o) => {
  u = String(u);
  if (u.includes("classicrank.com")) { const n = decodeURIComponent(u.split("/characters/")[1].split("?")[0]); return n === "Ghostname" ? new Response("{}", { status: 404 }) : new Response(JSON.stringify({ name: n })); }
  if (u.includes("clubfm-archive/contents/data/credits.json")) return new Response(JSON.stringify(CREDITS));
  if (u.endsWith("/download/FMWatcher.zip")) return new Response(zip);
  if (u.endsWith("/data/pay.json") && PAYJSON) return new Response(JSON.stringify(PAYJSON));
  if (u.includes("discord.com/api")) { sent.push([u, o && o.body]); return new Response(JSON.stringify({ id: "dmchan" })); }
  return new Response("{}", { status: 404 });
};
const sha = async (x) => { const b = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(x)); return [...new Uint8Array(b)].map((v) => v.toString(16).padStart(2, "0")).join(""); };
const json = (o, s = 200) => new Response(JSON.stringify(o), { status: s, headers: { "Content-Type": "application/json" } });
let ME = null;
const H = { whoami: async () => ME, isAdmin: (a) => !!a && a.id === "admin1", json, newCode: async () => "LNK234" };
const call = async (path, body, method) => { const url = new URL("https://api.maplefm.gg" + path); const r = await earnRoute(new Request(url, { method: method || (body ? "POST" : "GET"), body: body ? JSON.stringify(body) : undefined }), env, url, H); return r; };
const J = async (path, body) => (await call(path, body)).json();

// two accounts, each with a linked watcher
const idA = "a".repeat(16), idB = "b".repeat(16);
const hidA = (await sha("fm-inbox:" + idA)).slice(0, 16), hidB = (await sha("fm-inbox:" + idB)).slice(0, 16);
const A = { id: "111", name: "Alpha", inGuild: true, watchers: [{ hid: hidA }] }, B = { id: "222", name: "Beta", inGuild: true, watchers: [{ hid: hidB }] };
await KV.put("acct:111", JSON.stringify(A)); await KV.put("acct:222", JSON.stringify(B));
await KV.put("watcher:" + hidA, "111"); await KV.put("watcher:" + hidB, "222");

// 1. nobody signed in, and a signed-in account with no scans, see no earnings
ME = null; ok("signed out: no earnings", (await J("/earn/status")).signedIn === false);
ME = JSON.parse(kv.get("acct:111"));
let s = await J("/earn/status");
ok("no scans yet: steps 1 and 2 done, no board", s.steps.discord && s.steps.scanner && !s.steps.character && !s.scanned && !s.board, s);

// 2. the name read off the status bar: one count per hour; 3 separate hours before it's offered; a misread is dropped
const realNow = Date.now; let clock = Date.parse("2026-11-30T15:00:00Z"); Date.now = () => clock;
for (let h = 0; h < 3; h++) { for (let k = 0; k < 4; k++) await hudSeen(env, { id: idA, ign: "Maya" }, false, null, sha); clock += 3700e3; }
await hudSeen(env, { id: idA, ign: "Maye" }, false, null, sha); clock += 3700e3; await hudSeen(env, { id: idA, ign: "Maye" }, false, null, sha); clock += 3700e3; await hudSeen(env, { id: idA, ign: "Maye" }, false, null, sha);
await hudSeen(env, { id: "c".repeat(16), ign: "Stranger" }, false, null, sha);   // not linked: never counted
s = await J("/earn/status");
ok("the name read in 3 separate hours is offered, its misread is not", s.scanned && s.pending.length === 1 && s.pending[0].ign === "Maya", s.pending);
// Dec 10: one count per 5 minutes, so a name is offered after about 10 minutes of play, never from reads seconds apart
{ const t0 = clock; for (let k = 0; k < 6; k++) { await hudSeen(env, { id: idB, ign: "Quickname" }, false, null, sha); clock += 20e3; }
  ME = JSON.parse(kv.get("acct:222")); let q = await J("/earn/status");
  ok("reads seconds apart count once: no name offered yet", !(q.pending || []).some((x) => x.ign === "Quickname"), q.pending);
  clock += 301e3; await hudSeen(env, { id: idB, ign: "Quickname" }, false, null, sha); clock += 301e3; await hudSeen(env, { id: idB, ign: "Quickname" }, false, null, sha);
  q = await J("/earn/status");
  ok("three reads 5 minutes apart: the name is offered after about 10 minutes", (q.pending || []).some((x) => x.ign === "Quickname") && clock - t0 < 15 * 60e3, q.pending);
  sq.prepare("DELETE FROM hud WHERE ign = 'Quickname'").run(); ME = JSON.parse(kv.get("acct:111")); }
ok("an unlinked scanner's name is never stored", !sq.prepare("SELECT 1 FROM hud WHERE ign = 'Stranger'").get());

// 3. confirming: not in the game refused; yes sets it up; the same character on another account is refused
await hudSeen(env, { id: idB, ign: "Ghostname" }, false, null, sha); for (let h = 0; h < 3; h++) { clock += 3700e3; await hudSeen(env, { id: idB, ign: "Ghostname" }, false, null, sha); }
ME = JSON.parse(kv.get("acct:222"));
let r = await call("/earn/character", { ign: "Ghostname", world: "Windia" });
ok("a name the game's lookup doesn't know is refused", r.status === 400);
ME = JSON.parse(kv.get("acct:111"));
r = await J("/earn/character", { ign: "Maya", world: "Windia" });
ok("Yes sets the character up and finishes setup", r.ok && r.status.ready && r.status.payTo.ign === "Maya", r);
ok("the welcome message is held until the owner turns bot messages on", !sent.length, sent);
for (let h = 0; h < 3; h++) { clock += 3700e3; await hudSeen(env, { id: idB, ign: "Maya" }, false, null, sha); }
ME = JSON.parse(kv.get("acct:222"));
r = await call("/earn/character", { ign: "Maya", world: "Windia" });
ok("the same character on a second account is refused", r.status === 409);
ME = JSON.parse(kv.get("acct:222"));
r = await call("/earn/character", { ign: "Nobodyread", world: "Windia" });
ok("a name the scanner never read can't be claimed", r.status === 400);

// 4. the made-for-you download carries a one-time link code in config.json
ME = JSON.parse(kv.get("acct:111"));
r = await call("/earn/download");
const zb = new Uint8Array(await r.arrayBuffer()), zs = new TextDecoder("latin1").decode(zb);
ok("the download is a zip with the link code in config.json", r.headers.get("Content-Type") === "application/zip" && /"link_code": "LNK234"/.test(zs), zs.length);

// 5. /public/earners lists only set-up scanners
const e = await J("/public/earners");
ok("earners: only the set-up account's scanner", Object.keys(e.tags).join() === hidA.slice(0, 4) && e.tags[hidA.slice(0, 4)] === true, e);
ok("earners: no payout character or any other name in the public answer", !/Maya|Ghost|ign|payTo|world/i.test(JSON.stringify(e)) && Object.values(e.tags).every((v) => v === true), e);

// 6. the rate: weighted middle; days with too few items don't count; at most 20% from last week's lock
ok("rate: the weighted middle per 1,000 NX", rateOf([{ item: "A", typ: 30000, kind: "sale", salesN: 9 }, { item: "B", typ: 90000, kind: "sale", salesN: 3 }, { item: "C", typ: 5000, kind: "sale", salesN: 2 }], { a: 1000, b: 1500, c: 1000 }).rate === 30000);
for (let k = 1; k <= 7; k++) sq.prepare("INSERT INTO nxrate (day, world, rate, n) VALUES (?, ?, ?, ?)").run(new Date(clock - k * 864e5).toLocaleDateString("en-CA", { timeZone: "America/New_York" }), "Windia", 30000 + k * 100, k === 1 ? 5 : 20);
let rn = await rateNow(env, "Windia");
ok("rate: the middle of the good days of the last week", rn.rate === 30500 && rn.days === 6, rn);
await KV.put("nxlock:Windia", JSON.stringify({ rate: 20000 }));
rn = await rateNow(env, "Windia");
ok("rate: moves at most 20% from last week's lock", rn.rate === 24000 && /20%/.test(rn.why), rn);
kv.delete("nxlock:Windia");
rn = await rateNow(env, "Zenith");
ok("rate: Zenith with no sales falls back to Windia's and says so", rn.rate === 30500 && /Windia/.test(rn.why), rn);

// 7. payday: mesos at the rate, the weekly most, a small week rolled over, setup pending, a scanner with no account
const wk = MESO.from, wend = "2026-12-06";
CREDITS = { weeks: [{ start: "2026-12-07", end: "2026-12-13", current: true, rows: [] }, { start: wk, end: wend, current: false, rows: [
  { name: "Maya", person: "maya", tag: hidA.slice(0, 4), watchers: ["Maya-" + hidA.slice(0, 4)], credits: 20000, pays: 50, verified: 300, self: 0, hovers: 40 },
  { name: "Beta", person: "beta", tag: hidB.slice(0, 4), watchers: ["Beta-" + hidB.slice(0, 4)], credits: 400, pays: 1, verified: 20, self: 0, hovers: 2 },
  { name: "pebblo", person: "pebblo", tag: "5555", watchers: ["pebblo-5555"], credits: 1200, pays: 3, verified: 30, self: 0, hovers: 0 } ] }] };
const dry = await payday(env, { dry: true });
const row = (n) => dry.rows.find((x) => x.name === n) || {};
ok("payday: pay is capped at the weekly most, in mesos", row("Alpha").mesos === Math.round(MESO.usdCap * 30500) && row("Alpha").status === "open", row("Alpha"));
ok("payday: under 50K rolls into next week", row("Beta").status === "rolled", row("Beta"));
ok("payday: a scanner with no account is held for the owner to assign", row("pebblo").status === "unowned" && row("pebblo").mesos === 3 * 30500, row("pebblo"));
ok("a dry run saves nothing", !sq.prepare("SELECT 1 FROM claims").get());
await payday(env);
ok("payday: the claim is saved, the small week carried over", !!sq.prepare("SELECT 1 FROM claims WHERE acct = '111' AND status = 'open'").get() && kv.get("carry:222") === String(30500));
ok("payday: no bot message before the owner turns them on", sq.prepare("SELECT dm FROM claims WHERE acct = '111'").get().dm === "held");
const again = await payday(env);
ok("payday runs once a week", again.done === true);
// 7a. one scanner's row pays one account (Dec 10): a second Discord account linked to the same person's other install
// gets nothing from it, the row is never paid twice, and the daily report names the overlap
{
  const C0 = CREDITS, tagA = hidA.slice(0, 4);
  const hidC = (await sha("fm-inbox:" + "d".repeat(16))).slice(0, 16), tagC = hidC.slice(0, 4);
  const A2 = JSON.parse(kv.get("acct:111")); A2.watchers = [{ hid: hidA, at: 1000 }]; await KV.put("acct:111", JSON.stringify(A2));
  await KV.put("acct:333", JSON.stringify({ id: "333", name: "AlphaTwo", inGuild: true, watchers: [{ hid: hidC, at: 2000 }] })); await KV.put("watcher:" + hidC, "333");
  CREDITS = { weeks: [C0.weeks[0], Object.assign({}, C0.weeks[1], { rows: C0.weeks[1].rows.map((r) => r.person === "maya" ? Object.assign({}, r, { watchers: ["Maya-" + tagA, "Maya-" + tagC] }) : r) })] };
  sq.prepare("DELETE FROM claims").run(); kv.delete("earn:payday:" + wk); kv.delete("carry:222"); clock += 120e3; Date.now = () => clock;
  const d = await payday(env, { dry: true });
  ok("two accounts on one scanner row: one claim, to the account that linked first", d.rows.filter((x) => x.acct === "111").length === 1 && !d.rows.some((x) => x.acct === "333"), d.rows.map((x) => [x.acct, x.mesos]));
  ok("the week's total is not doubled", d.total === 25 + 1 + 3, d.total);
  const { sharedRows } = await import("../worker/src/earn.js");
  const sh = sharedRows(CREDITS.weeks[1], [JSON.parse(kv.get("acct:111")), JSON.parse(kv.get("acct:333")), JSON.parse(kv.get("acct:222"))]);
  ok("the overlap is named for the owner", sh.length === 1 && sh[0].holder === "Alpha" && String(sh[0].others) === "AlphaTwo", sh);
  kv.delete("acct:333"); kv.delete("watcher:" + hidC); CREDITS = C0; clock += 120e3; Date.now = () => clock;
}
// 7a2. a week scanned only on a person's unlinked installs still pays their account (Dec 10): the row carries the
// account's name. An account that linked one of the row's scanners always comes before one that only shares the name.
{
  const C0 = CREDITS, tagA = hidA.slice(0, 4);
  const hidD = (await sha("fm-inbox:" + "e".repeat(16))).slice(0, 16);
  await KV.put("acct:444", JSON.stringify({ id: "444", name: "Quill.", ign: "quillan", inGuild: true, watchers: [{ hid: hidD, at: 500 }] })); await KV.put("watcher:" + hidD, "444");
  await KV.put("acct:555", JSON.stringify({ id: "555", name: "NoScanner", ign: "quillan", inGuild: true, watchers: [] }));
  CREDITS = { balances: [{ name: "quillan", person: "quillan", tag: "quillan", owed: 2, owner: false, direct: false }], weeks: [C0.weeks[0], Object.assign({}, C0.weeks[1], { rows: C0.weeks[1].rows.concat([
    { name: "quillan", person: "quillan", tag: "a1b2", watchers: ["quillan-a1b2", "quillan-b7c8"], credits: 1022, pays: 2.56, verified: 8, self: 0, hovers: 505 }]) })] };
  const P0 = PAYJSON; PAYJSON = { rollover: { on: true, hold: [] } };
  sq.prepare("DELETE FROM claims").run(); kv.delete("earn:payday:" + wk); kv.delete("carry:222"); clock += 120e3; Date.now = () => clock;
  let d = await payday(env, { dry: true }); const v = d.rows.find((x) => x.acct === "444") || {};
  ok("a week on unlinked installs goes to the account with that name", v.credits === 1022 && !d.rows.some((x) => x.acct === "p:quillan") && !d.rows.some((x) => x.acct === "555"), d.rows.map((x) => [x.acct, x.credits, x.mesos]));
  ok("the leftover dollar balance under that name rolls to the same account", v.roll === 2 * 30500 && v.mesos === Math.floor(2.56 * 30500) + 2 * 30500, v);
  // someone else types the same name and links a scanner later: the first account keeps the row, and the overlap is named
  const hidE = (await sha("fm-inbox:" + "f".repeat(16))).slice(0, 16);
  await KV.put("acct:666", JSON.stringify({ id: "666", name: "Copycat", ign: "QuilLan", inGuild: true, watchers: [{ hid: hidE, at: 9000 }] }));
  clock += 120e3; Date.now = () => clock; d = await payday(env, { dry: true });
  ok("a later account typing the same name gets nothing", (d.rows.find((x) => x.acct === "444") || {}).credits === 1022 && !d.rows.some((x) => x.acct === "666"), d.rows.map((x) => [x.acct, x.credits]));
  // and one that typed the name first but never linked the row's scanners loses to the account that did link one
  const a1 = JSON.parse(kv.get("acct:111")); await KV.put("acct:666", JSON.stringify({ id: "666", name: "Copycat", ign: "Maya", inGuild: true, watchers: [{ hid: hidE, at: 1 }] }));
  clock += 120e3; Date.now = () => clock; d = await payday(env, { dry: true });
  ok("a linked scanner beats a typed name, however early", d.rows.some((x) => x.acct === "111" && x.credits === 20000) && !d.rows.some((x) => x.acct === "666"), [a1.ign, d.rows.map((x) => [x.acct, x.credits])]);
  for (const k of ["acct:444", "acct:555", "acct:666", "watcher:" + hidD]) kv.delete(k);
  CREDITS = C0; PAYJSON = P0; clock += 120e3; Date.now = () => clock;
}
// 7b. leftover dollar balances (Dec 10): paid once in mesos at full dollar value, only to the linked scanner's account,
// never matched by name, and not for anyone on hold
{
  const C0 = CREDITS, P0 = PAYJSON, tagA = hidA.slice(0, 4), tagB = hidB.slice(0, 4);
  sq.prepare("DELETE FROM claims").run(); kv.delete("earn:payday:" + wk); kv.delete("carry:222");
  CREDITS = Object.assign({}, C0, { balances: [
    { name: "Maya", person: "maya", tag: tagA, owed: 4, owner: false, direct: false },
    { name: "Beta", person: "beta", tag: tagB, owed: 2, owner: false, direct: false },
    { name: "Alpha", person: "alpha", tag: "alpha", owed: 9, owner: false, direct: false },      // same name as an account, no linked scanner
    { name: "Brann", person: "brann", tag: tagA, owed: 50, owner: false, direct: true },
    { name: "Boss", person: "boss", tag: tagA, owed: 30, owner: true, direct: false } ] });
  clock += 120e3; Date.now = () => clock;   // past the Worker's one-minute copy of the credits file
  PAYJSON = { rollover: { on: false } };
  let d = await payday(env, { dry: true }); const rw = (n) => d.rows.find((x) => x.name === n) || {};
  ok("rollover off: pay is as before", rw("Alpha").mesos === Math.round(MESO.usdCap * 30500) && !rw("Alpha").roll, rw("Alpha"));
  PAYJSON = { rollover: { on: true, hold: ["Beta"] } };
  d = await payday(env, { dry: true });
  ok("rollover: $4 is added at full dollar value, over the weekly most", rw("Alpha").roll === 4 * 30500 && rw("Alpha").mesos === Math.round(MESO.usdCap * 30500) + 4 * 30500, rw("Alpha"));
  ok("rollover: a name match, a hand-paid helper and the owner are never rolled", rw("Alpha").rollUsd === 4 && String(rw("Alpha").rollPeople) === "maya", rw("Alpha"));
  ok("rollover: a scanner on hold gets none", !rw("Beta").roll && rw("Beta").mesos === 30500, rw("Beta"));
  ok("rollover: a dry run spends nothing", !kv.get("rollusd:maya"));
  await payday(env);
  ok("rollover: the claim holds it and the balance is marked spent", sq.prepare("SELECT mesos FROM claims WHERE acct = '111'").get().mesos === Math.round(MESO.usdCap * 30500) + 4 * 30500 && JSON.parse(kv.get("rollusd:maya")).usd === 4 && !!sq.prepare("SELECT 1 FROM paylog WHERE what = 'rollover'").get());
  kv.delete("earn:payday:" + wk); sq.prepare("DELETE FROM claims").run();
  d = await payday(env, { dry: true });
  ok("rollover: never paid twice", !rw("Alpha").roll && rw("Alpha").mesos === Math.round(MESO.usdCap * 30500), rw("Alpha"));
  PAYJSON = { rollover: { on: true, hold: [] } };
  d = await payday(env, { dry: true });
  ok("rollover: off hold, it joins the week and the carry", rw("Beta").roll === 2 * 30500 && rw("Beta").mesos === 30500 + 30500 + 2 * 30500, rw("Beta"));   // week + last week's carry + the $2
  CREDITS = C0; PAYJSON = P0; kv.delete("rollusd:maya"); kv.delete("carry:222"); clock += 120e3; Date.now = () => clock;
  await payday(env);
}

// 8. claiming: only the owner, by the Discord button or the page; Paid once; admin only
let it = await earnInteraction(env, { data: { custom_id: "fmclaim:" + wk }, user: { id: "222" } });
ok("someone else's Claim button does nothing", it.type === 4 && it.data.flags === 64 && sq.prepare("SELECT status FROM claims WHERE acct = '111'").get().status === "open", it);
it = await earnInteraction(env, { data: { custom_id: "fmclaim:" + wk }, user: { id: "111" } });
ok("the owner's tap claims it and asks when they're on", it.type === 7 && /Claimed/.test(it.data.content) && sq.prepare("SELECT status FROM claims WHERE acct = '111'").get().status === "claimed", it);
it = await earnInteraction(env, { data: { custom_id: "fmusual:" + wk, values: ["evening", "weekend", "bogus"] }, user: { id: "111" } });
ok("play times saved, made-up ones dropped", sq.prepare("SELECT usual FROM claims WHERE acct = '111'").get().usual === "evening,weekend");
ME = JSON.parse(kv.get("acct:111"));
r = await call("/admin/payouts");
ok("the pay list is admin only", r.status === 403);
ME = { id: "admin1", name: "Maya" };
const pl = await J("/admin/payouts");
ok("no bot message or page text uses the owner's real name", !OWNER.test(Object.values(pl.texts).join(" ")), pl.texts);
ok("the pay list shows the claim to send first, with play times", pl.rows[0].acct === "111" && pl.rows[0].status === "claimed" && pl.rows[0].usual === "evening,weekend", pl.rows[0]);
await J("/admin/payouts/paid", { week: wk, acct: "111" }); const p2 = await J("/admin/payouts/paid", { week: wk, acct: "111" });
ok("Paid records once", p2.already === true && sq.prepare("SELECT COUNT(*) AS n FROM paylog WHERE what = 'paid'").get().n === 1);

// 9. a claim nobody took expires after 7 days
sq.prepare("INSERT INTO claims (week, acct, world, ign, mesos, rate, status, t_open) VALUES ('2026-11-23', '222', 'Windia', 'x', 60000, 30000, 'open', ?)").run(Math.floor(clock / 1000) - 8 * 86400);
clock = Date.parse("2026-12-05T13:31:00Z");   // a half-hour sweep on a Saturday morning, Eastern
const { earnCron } = await import("../worker/src/earn.js");
await earnCron(env, { summaryRows: async () => [] });
ok("unclaimed after 7 days: expired", sq.prepare("SELECT status FROM claims WHERE week = '2026-11-23'").get().status === "expired");

// 10. a scanner with logged scans sees the ranking and its own week in mesos
ME = JSON.parse(kv.get("acct:111"));
CREDITS.weeks[0].rows = [{ name: "Maya", person: "maya", tag: hidA.slice(0, 4), watchers: [], credits: 4000, pays: 10, verified: 50, self: 0, hovers: 9 }];
await new Promise((res) => setTimeout(res, 10));
Date.now = () => clock + 120e3;
s = await J("/earn/status");
ok("a scanner sees their week in mesos and the ranking", s.week && s.week.hovers === 9 && s.board && s.board.length === 1 && s.board[0].me, s.week);
ok("no dollar figure in anything a scanner sees", !/\$|usd|dollar/i.test(JSON.stringify(s)), JSON.stringify(s).match(/.{20}(\$|usd|dollar).{20}/i));
// 11. crews: anyone can join anyone's crew; locked once joined; no loops; only the admin moves people
const { crewJoin, crewCode, crewWho } = await import("../worker/src/earn.js");
const C = { id: "333", name: "Gamma", watchers: [] }; await KV.put("acct:333", JSON.stringify(C));
const ca = await crewCode(env, JSON.parse(kv.get("acct:111"))), cc = await crewCode(env, JSON.parse(kv.get("acct:333")));
ok("every account gets its own crew code", /^[A-Z2-9]{6}$/.test(ca) && ca !== cc && (await crewWho(env, ca)).name === "Maya");
let g = JSON.parse(kv.get("acct:333"));
ok("someone already scanning can join a crew", (await crewJoin(env, JSON.parse(kv.get("acct:222")), ca, "code")).ok === true);
ok("joining is locked once done", !!(await crewJoin(env, JSON.parse(kv.get("acct:222")), cc, "code")).error);
ok("your own code is refused", !!(await crewJoin(env, g, cc, "code")).error);
ok("Gamma joins Beta's crew", (await crewJoin(env, g, await crewCode(env, JSON.parse(kv.get("acct:222"))), "link")).ok === true);
ok("no loops: Maya can't join a crew below her", /above/.test((await crewJoin(env, JSON.parse(kv.get("acct:111")), cc, "code")).error || ""));
ok("the admin can move someone", (await crewJoin(env, JSON.parse(kv.get("acct:333")), ca, "admin")).ok === true && JSON.parse(kv.get("acct:333")).crew.by === "111");
ok("a wrong code is refused", !!(await crewJoin(env, { id: "444" }, "ZZZZZZ", "code")).error);

// 12. the weekly budget: all meso pay together worth at most the week's budget, everyone scaled by one fraction
sq.prepare("DELETE FROM claims").run(); kv.delete("earn:payday:" + wk); kv.delete("carry:222");
CREDITS.weeks[1].math = { weekly_budget: 40 };
CREDITS.weeks[1].rows = [{ name: "Maya", person: "maya", tag: hidA.slice(0, 4), watchers: [], credits: 20000, pays: 25 }, { name: "Beta", person: "beta", tag: hidB.slice(0, 4), watchers: [], credits: 20000, pays: 25 }];
clock += 300e3; Date.now = () => clock;
const bd = await payday(env, { dry: true });
const tot = bd.rows.reduce((t, r) => t + r.mesos, 0);
ok("over budget: everyone scaled by one fraction, total within the budget", bd.scale === 0.8 && tot <= 40 * bd.rows[0].rate && bd.rows.every((r) => r.mesos === Math.floor(25 * 0.8 * r.rate)), bd);
// 13. Crew Pay on (pay.json crew.on): shares on top of base pay, a held link waits, a flagged link pays nothing,
// the claim shows two lines, the Crew tab, the owner's crew page, clearing a link pays its bucket
const { crewCommand, CREW_TEXT } = await import("../worker/src/earn.js");
PAYJSON = { crew: { on: true, from: wk } }; clock += 400e3; Date.now = () => clock;
const nowSec = Math.floor(clock / 1000), mk = async (id, name, hid, extra) => { const a = Object.assign({ id, name, inGuild: true, watchers: [{ hid }], chars: [{ ign: name, world: "Windia" }], payTo: { ign: name, world: "Windia" } }, extra); await KV.put("acct:" + id, JSON.stringify(a)); return a; };
await mk("444", "Delta", "d4d4000000000000", { crew: { by: "111", at: nowSec - 20 * 86400 } });
await mk("555", "Echo", "e5e5000000000000", { crew: { by: "444", at: nowSec - 3 * 86400 } });
await mk("666", "Foxy", "f6f6000000000000", { crew: { by: "111", at: nowSec - 20 * 86400 }, discordCreated: nowSec - 22 * 86400 });
const d3 = { "2026-12-01": 300, "2026-12-02": 300, "2026-12-03": 400 };
CREDITS.weeks[1].math = { weekly_budget: 1000 };
CREDITS.weeks[1].rows = [{ name: "Maya", person: "maya", tag: hidA.slice(0, 4), watchers: [], credits: 20000, pays: 20, days: d3 },
  { name: "Delta", person: "delta", tag: "d4d4", watchers: [], credits: 1000, pays: 10, days: d3 },
  { name: "Echo", person: "echo", tag: "e5e5", watchers: [], credits: 1000, pays: 10, days: d3 },
  { name: "Foxy", person: "foxy", tag: "f6f6", watchers: [], credits: 1000, pays: 10, days: d3 }];
CREDITS.weeks[0].rows = CREDITS.weeks[1].rows;
sq.prepare("DELETE FROM claims").run(); kv.delete("earn:payday:" + wk);
let cd = await payday(env, { dry: true });
const crowM = cd.rows.find((x) => x.acct === "111"), rt = crowM.rate;
ok("crew on: Maya earns 10% of Delta's pay on top of her own", cd.crewOn && crowM.crew === Math.floor(1 * rt) && crowM.mesos === Math.floor(20 * rt) + Math.floor(1 * rt), crowM);
ok("crew: nothing crosses a flagged link (a Discord account 2 days old at joining)", cd.crewUsd === 1, cd.crewUsd);
ok("crew: a held link's share isn't paid yet", !cd.rows.some((x) => x.acct === "444" && x.crew > 0));
await payday(env);
ok("crew: held shares wait in buckets for Delta and Maya", Math.abs(Number(kv.get("crewhold:111|555")) - 0.5) < 1e-9 && Math.abs(Number(kv.get("crewhold:444|555")) - 1) < 1e-9, [...kv.keys()].filter((k) => k.startsWith("crewhold")));
ok("crew: the claim keeps the crew part", sq.prepare("SELECT crew FROM claims WHERE acct = '111'").get().crew === Math.floor(1 * rt));
const { CLAIM_TEXT } = await import("../worker/src/earn.js");
ok("crew: the claim message shows two lines", /Your scanning: .* · Your crew: /.test(CLAIM_TEXT.open({ label: "x", mesos: 900000, crew: 100000, ign: "Maya", world: "Windia", by: "Fri" })) && !/Your crew/.test(CLAIM_TEXT.open({ label: "x", mesos: 900000, crew: 0, ign: "Maya", world: "Windia", by: "Fri" })));
ME = JSON.parse(kv.get("acct:111"));
s = await J("/earn/status");
const recs = Object.fromEntries(s.crew.recruits.map((x) => [x.name, x.state]));
ok("Crew tab: recruits by name with their state", s.crew.on && recs.Delta === "active" && recs.Foxy === "check" && s.crew.legs === 1 && s.crew.depth === 2 && s.crew.levels[0].people === 4 && s.crew.levels[1].people === 1, s.crew);
ok("Crew tab: no dollar figure, deeper levels only as counts", !/\$|usd|dollar/i.test(JSON.stringify(s.crew)) && !/Echo/.test(JSON.stringify(s.crew)), s.crew);
const cmd = await crewCommand(env, { user: { id: "111" } });
ok("/crew: the link and this week's crew, only for you", cmd.data.flags === 64 && /earn\?r=/.test(cmd.data.content) && /Active recruits this week: \*\*1\*\*/.test(cmd.data.content), cmd.data.content);
ok("/crew: someone with no scans gets the setup line", /Set up at/.test((await crewCommand(env, { user: { id: "999" } })).data.content));
ME = { id: "admin1", name: "Maya" };
const tree = await J("/admin/payouts/crewtree");
ok("the owner's crew page: the tree with link states and crew pay next to base pay", tree.rows.find((x) => x.id === "666").link === "flagged" && tree.rows.find((x) => x.id === "555").link === "held" && tree.share > 0 && tree.share < 0.2, tree);
await J("/admin/payouts/crewlink", { acct: "555", act: "clear" });
sq.prepare("DELETE FROM claims").run(); kv.delete("earn:payday:" + wk); clock += 120e3; Date.now = () => clock;
cd = await payday(env, { dry: true });
ok("crew: clearing a held link pays it now, and both buckets", Math.abs(cd.crewUsd - (1 + 1 + 1 + 0.5 + 0.5)) < 1e-9, cd.crewUsd);
ok("crew: the scale watch is worked out each payday", cd.watch && Math.abs(cd.watch.share - 4 / 50) < 1e-9 && cd.watch.bigName === "Maya" && cd.watch.bigSize === 5, cd.watch);
await J("/admin/payouts/crewlink", { acct: "444", act: "remove" });
ok("removing someone moves their crew up to the person above", JSON.parse(kv.get("acct:555")).crew.by === "111" && !JSON.parse(kv.get("acct:444")).crew);
ok("no crew text uses the owner's real name", !OWNER.test(CREW_TEXT.mine({ code: "X", on: true, mesos: 1, heldMesos: 1, legs: 1, depth: 2 }) + CREW_TEXT.mine({ code: "X", on: false }) + CREW_TEXT.none()));
// 14. Crew Pay's own pool (owner, Nov 30: $50): over it only crew pay is scaled; what it doesn't use goes back to
// scanning pay. The pool fill a scanner sees, the same-hours check, and the owner's Friday note.
const hrs = Array.from({ length: 12 }, (_, i) => 490000 + i);
for (const r of CREDITS.weeks[1].rows) if (r.name === "Maya" || r.name === "Echo") r.hourset = hrs;
CREDITS.weeks[1].math = { weekly_budget: 40 }; PAYJSON = { crew: { on: true, from: wk, slice: 1 } };
sq.prepare("DELETE FROM claims").run(); kv.delete("earn:payday:" + wk); clock += 400e3; Date.now = () => clock;
cd = await payday(env, { dry: true });
const m14 = cd.rows.find((x) => x.acct === "111"), r14 = m14.rate;
ok("crew pool: crews earning more than the slice are scaled inside it", Math.abs(cd.crewScale - 1 / 1.5) < 1e-9 && m14.crew === Math.floor(1.5 * (1 / 1.5) * r14), [cd.crewScale, m14.crew, cd.crewUsd]);
ok("crew pool: scanning pay gets the rest of the budget", Math.abs(cd.scale - 39 / 50) < 1e-9 && m14.mesos === Math.floor(20 * (39 / 50) * r14) + m14.crew, [cd.scale, m14.mesos]);
PAYJSON = { crew: { on: true, from: wk, slice: 50 } }; clock += 400e3; Date.now = () => clock;
cd = await payday(env, { dry: true });
ok("crew pool: what crews don't use goes back to scanning pay", cd.crewScale === 1 && Math.abs(cd.scale - (40 - 1.5) / 50) < 1e-9, [cd.crewScale, cd.scale]);
ok("same hours: a recruit scanning the same hours as their recruiter is shown to the owner", cd.watch.same.length === 1 && /Echo and Maya \(100%\)/.test(cd.watch.same[0]), cd.watch.same);
ME = JSON.parse(kv.get("acct:111")); s = await J("/earn/status");
ok("a scanner sees how full this week's pool is, as a share only", s.pool && s.pool.used === 20 && s.pool.scale === 100 && !/\$|usd|dollar/i.test(JSON.stringify(s.pool)), s.pool);
ok("Crew tab: 2 levels, no width rule", s.crew.settings.levels === 2 && s.crew.settings.legs === false && s.crew.depth === 2 && s.crew.levels.length <= 2, s.crew.settings);
env.ADMIN_IDS = "admin1"; await KV.put("earn:dm_ok", "1"); sent.length = 0;
await payday(env);
const note = sent.map((x) => String(x[1] || "")).find((b) => /Payday for/.test(b)) || "";
if (process.env.SHOWNOTE) console.log(JSON.parse(note).content);
ok("the owner's Friday note: pools, biggest crew, average pay, new recruits, same hours", /Scanning pay used/.test(note) && /of the crew pool/.test(note) && /Average pay/.test(note) && /New recruits in the last 4 weeks/.test(note) && /Same hours as their recruiter/.test(note) && !OWNER.test(note), note);
kv.delete("earn:dm_ok");
// 15. the meso emoji: set up once, then after every meso amount in bot messages
const { withMeso } = await import("../worker/src/earn.js");
ME = { id: "admin1", name: "Maya" };
const realFetch = globalThis.fetch; globalThis.fetch = async (u, o) => { u = String(u); if (u.endsWith("/emojis") && (!o || !o.method)) return new Response("[]"); if (u.endsWith("/emojis")) return new Response(JSON.stringify({ id: "777", name: "meso" })); if (u.endsWith("meso@2x.png")) return new Response(new Uint8Array([137, 80, 78, 71])); return realFetch(u, o); };
const em = await J("/admin/payouts/emoji", {});
globalThis.fetch = realFetch;
ok("meso emoji: added to the server once and remembered", em.ok && em.id === "777" && kv.get("earn:mesoemoji") === "777", em);
const wm = await withMeso(env, CLAIM_TEXT.open({ label: "x", mesos: 900000, crew: 100000, ign: "Maya", world: "Windia", by: "Fri" }));
ok("meso emoji: after every meso amount in bot messages", (wm.match(/<:meso:777>/g) || []).length === 3, wm);
// 16. the two crew messages (the owner OK'd Nov 30): a new recruit tells the recruiter; a cleared link tells them once
await KV.put("earn:dm_ok", "1"); sent.length = 0;
await KV.put("acct:888", JSON.stringify({ id: "888", name: "Newbie", inGuild: true, watchers: [], payTo: { ign: "Newb", world: "Windia" }, chars: [{ ign: "Newb", world: "Windia" }] }));
const jr = await crewJoin(env, JSON.parse(kv.get("acct:888")), await crewCode(env, JSON.parse(kv.get("acct:111"))), "link");
const joinedMsg = sent.map((x) => String(x[1] || "")).find((b) => /New recruit/.test(b)) || "";
ok("new recruit: the recruiter gets a message", jr.ok && /New recruit: Newb joined your crew/.test(joinedMsg), joinedMsg);
const n8 = JSON.parse(kv.get("acct:888")); n8.crew.at -= 15 * 86400; await KV.put("acct:888", JSON.stringify(n8)); await KV.put("crewhold:111|888", "2");
sent.length = 0; clock = Date.parse("2026-12-08T15:00:30Z"); Date.now = () => clock;
await earnCron(env, { summaryRows: async () => [] });
const clr = sent.map((x) => String(x[1] || "")).filter((b) => /Link cleared: Newb/.test(b));
ok("link cleared: the recruiter is told once, with what was held", clr.length === 1 && /mesos held since they joined/.test(clr[0]) && !!JSON.parse(kv.get("acct:888")).crew.toldClear, clr);
sent.length = 0; clock += 1800e3; await earnCron(env, { summaryRows: async () => [] });
ok("link cleared: never told twice", !sent.some((x) => /Link cleared: Newb/.test(String(x[1] || ""))));
ok("a flagged link never gets the cleared message", !sent.concat([]).some((x) => /Link cleared: Foxy/.test(String(x[1] || ""))));
kv.delete("earn:dm_ok");
Date.now = realNow;
console.log(log.join("\n")); process.exit(log.some((l) => l.startsWith("FAIL")) ? 1 : 0);
