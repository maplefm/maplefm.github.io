// Earn in mesos (Nov 30 2026): the Worker side on a fake KV and a real SQLite standing in for D1.
// Status and the three steps, the name off the status bar (3 separate hours, misreads dropped), one character per
// account, the made-for-you download, payday (rate, cap, rollover, setup, no account), only the owner claims,
// the 7-day expiry, Paid once, admin only, earnings hidden from anyone without logged scans, no bot message before
// owner turns them on. Run: node tests/meso-worker.mjs
import { DatabaseSync } from "node:sqlite";
import fs from "fs";
import { MESO, hudSeen, earnRoute, earnInteraction, payday, rateNow, rateOf } from "../worker/src/earn.js";
const log = []; const ok = (n, c, x) => log.push((c ? "ok   " : "FAIL ") + n + (c ? "" : " | " + String(JSON.stringify(x)).slice(0, 300)));

const sq = new DatabaseSync(":memory:");
const D1 = { prepare(sql) { const st = { args: [], bind(...a) { st.args = a.map((v) => v === undefined ? null : v); return st; }, run() { sq.prepare(sql).run(...st.args); return {}; }, all() { return { results: sq.prepare(sql).all(...st.args) }; }, first() { return sq.prepare(sql).get(...st.args) || null; } }; return st; },
  batch(arr) { for (const s of arr) s.run(); return []; } };
const kv = new Map();
const KV = { async get(k, t) { const v = kv.get(k); if (v == null) return null; return t === "json" || (t && t.type === "json") ? JSON.parse(v) : v; }, async put(k, v) { kv.set(k, String(v)); }, async delete(k) { kv.delete(k); },
  async list({ prefix }) { return { keys: [...kv.keys()].filter((k) => k.startsWith(prefix)).map((name) => ({ name })), list_complete: true }; } };
const env = { INBOX_DB: D1, ACCOUNTS: KV, SITE: "https://maplefm.gg", ARCHIVE_READ: "x", DISCORD_BOT_TOKEN: "t" };

// outside calls: the game's character lookup, the archive's credits.json, the download, Discord
const sent = []; let CREDITS = null;
const zip = fs.readFileSync(new URL("../download/FMWatcher.zip", import.meta.url));
globalThis.fetch = async (u, o) => {
  u = String(u);
  if (u.includes("classicrank.com")) { const n = decodeURIComponent(u.split("/characters/")[1].split("?")[0]); return n === "Ghostname" ? new Response("{}", { status: 404 }) : new Response(JSON.stringify({ name: n })); }
  if (u.includes("clubfm-archive/contents/data/credits.json")) return new Response(JSON.stringify(CREDITS));
  if (u.endsWith("/download/FMWatcher.zip")) return new Response(zip);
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
ok("an unlinked scanner's name is never stored", !sq.prepare("SELECT 1 FROM hud WHERE ign = 'Stranger'").get());

// 3. confirming: not in the game refused; yes sets it up; the same character on another account is refused
await hudSeen(env, { id: idB, ign: "Ghostname" }, false, null, sha); for (let h = 0; h < 3; h++) { clock += 3700e3; await hudSeen(env, { id: idB, ign: "Ghostname" }, false, null, sha); }
ME = JSON.parse(kv.get("acct:222"));
let r = await call("/earn/character", { ign: "Ghostname", world: "Windia" });
ok("a name the game's lookup doesn't know is refused", r.status === 400);
ME = JSON.parse(kv.get("acct:111"));
r = await J("/earn/character", { ign: "Maya", world: "Windia" });
ok("Yes sets the character up and finishes setup", r.ok && r.status.ready && r.status.payTo.ign === "Maya", r);
ok("the welcome message is held until owner turns bot messages on", !sent.length, sent);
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
ok("earners: only the set-up account's scanner", Object.keys(e.tags).join() === hidA.slice(0, 4) && e.tags[hidA.slice(0, 4)] === "Maya", e);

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
  { name: "smurp", person: "smurp", tag: "5555", watchers: ["smurp-5555"], credits: 1200, pays: 3, verified: 30, self: 0, hovers: 0 } ] }] };
const dry = await payday(env, { dry: true });
const row = (n) => dry.rows.find((x) => x.name === n) || {};
ok("payday: pay is capped at the weekly most, in mesos", row("Alpha").mesos === Math.round(MESO.usdCap * 30500) && row("Alpha").status === "open", row("Alpha"));
ok("payday: under 50K rolls into next week", row("Beta").status === "rolled", row("Beta"));
ok("payday: a scanner with no account is held for owner to assign", row("smurp").status === "unowned" && row("smurp").mesos === 3 * 30500, row("smurp"));
ok("a dry run saves nothing", !sq.prepare("SELECT 1 FROM claims").get());
await payday(env);
ok("payday: the claim is saved, the small week carried over", !!sq.prepare("SELECT 1 FROM claims WHERE acct = '111' AND status = 'open'").get() && kv.get("carry:222") === String(30500));
ok("payday: no bot message before owner turns them on", sq.prepare("SELECT dm FROM claims WHERE acct = '111'").get().dm === "held");
const again = await payday(env);
ok("payday runs once a week", again.done === true);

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
ok("no bot message or page text uses owner's real name", !/owner/.test(Object.values(pl.texts).join(" ")), pl.texts);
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
Date.now = realNow;
console.log(log.join("\n")); process.exit(log.some((l) => l.startsWith("FAIL")) ? 1 : 0);
