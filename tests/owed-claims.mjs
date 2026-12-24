// worker/src/earn.js: the daily message about claims still to pay, and its Paid and Undo buttons. Made-up claims, a
// fake Discord and a real SQLite standing in for D1; no network. Run: node tests/owed-claims.mjs   EARN=<file> checks another copy
import { DatabaseSync } from "node:sqlite"; import path from "node:path"; import { fileURLToPath, pathToFileURL } from "node:url";
const SRC = path.join(path.dirname(fileURLToPath(import.meta.url)), "../worker/src/");
const { earnCron, earnInteraction, earnRoute, oweMessage, OWE } = await import(pathToFileURL(process.env.EARN || SRC + "earn.js").href);
let fails = 0; const ok = (n, c, x) => { console.log((c ? "ok   " : "FAIL ") + n + (c ? "" : " | " + String(JSON.stringify(x)).slice(0, 400))); if (!c) fails++; };
const OWNER = "100000000000000001", W1 = "2026-11-30", W2 = "2026-12-07", at = (iso) => { clock = Date.parse(iso); }, S = (iso) => Math.floor(Date.parse(iso) / 1000);
let clock = 0, answers = [], posts = [], sq, kv, env, breakDb = false; Date.now = () => clock;
globalThis.setTimeout = ((real) => (f, ms) => real(f, Math.min(ms || 0, 5)))(globalThis.setTimeout);   // dm.js's short waits
const say = (a) => { if (!a) throw new Error("no answer"); return new Response(JSON.stringify(a[1] || {}), { status: a[0] }); };
globalThis.fetch = async (u, o) => {
  u = String(u); if (!u.includes("discord.com/api")) return new Response("{}", { status: 404 });
  const b = JSON.parse(o.body); if (u.endsWith("/users/@me/channels")) return new Response(JSON.stringify({ id: "dm-" + b.recipient_id }));
  posts.push({ to: u.split("/channels/dm-")[1].split("/")[0], b }); return say(answers.length ? answers.shift() : [200, { id: "m" + posts.length }]);
};
function fresh() {
  sq = new DatabaseSync(":memory:"); kv = new Map([["earn:dm_ok", "1"]]); posts = []; answers = []; breakDb = false;
  const D1 = { prepare(sql) { const st = { a: [], bind(...a) { st.a = a.map((v) => v === undefined ? null : v); return st; }, async run() { if (breakDb && /^UPDATE/.test(sql)) throw new Error("down"); return { meta: { changes: Number(sq.prepare(sql).run(...st.a).changes) } }; }, async all() { return { results: sq.prepare(sql).all(...st.a) }; }, async first() { return sq.prepare(sql).get(...st.a) || null; } }; return st; }, async batch(v) { for (const s of v) await s.run(); return []; } };
  const KV = { async get(k, t) { const v = kv.get(k); return v == null ? null : t === "json" ? JSON.parse(v) : v; }, async put(k, v) { kv.set(k, String(v)); }, async delete(k) { kv.delete(k); }, async list() { return { keys: [], list_complete: true }; } };
  env = { INBOX_DB: D1, ACCOUNTS: KV, DISCORD_BOT_TOKEN: "t", ADMIN_IDS: OWNER + ", notanumber" };
  sq.exec("CREATE TABLE claims (week TEXT NOT NULL, acct TEXT NOT NULL, world TEXT NOT NULL, ign TEXT NOT NULL, credits REAL, mesos INTEGER NOT NULL, rate INTEGER NOT NULL, status TEXT NOT NULL, t_open INTEGER, t_claim INTEGER, t_paid INTEGER, usual TEXT, dm TEXT, note TEXT, crew INTEGER, PRIMARY KEY (week, acct)); CREATE TABLE paylog (t INTEGER NOT NULL, who TEXT, what TEXT NOT NULL, acct TEXT, detail TEXT)");
}
const claim = (week, acct, ign, mesos, status, tc, usual) => sq.prepare("INSERT INTO claims (week, acct, world, ign, mesos, rate, status, t_open, t_claim, usual, dm) VALUES (?, ?, 'Windia', ?, ?, 30000, ?, ?, ?, ?, 'sent')").run(week, acct, ign, mesos, status, S("2026-12-18T13:30:00Z"), tc || null, usual || null);
const two = () => { claim(W1, "201", "Madeupone", 84000, "claimed", S("2026-12-10T18:00:00Z"), "evening,weekend"); claim(W1, "202", "Madeuptwo", 61500, "claimed", S("2026-12-13T18:00:00Z")); claim(W2, "203", "Notyet", 90000, "open"); };
const cron = () => earnCron(env, { summaryRows: async () => [] }), row = (a) => sq.prepare("SELECT * FROM claims WHERE acct = ?").get(a), logs = (w) => sq.prepare("SELECT COUNT(*) AS n FROM paylog WHERE what = ?").get(w).n;
const state = () => JSON.parse(kv.get("earn:owed:" + OWNER) || "{}").status;
const parts = (l) => (l || []).flatMap((x) => [x].concat(parts(x.components), x.accessory ? [x.accessory] : [])), txt = (m) => parts((m || {}).components).filter((x) => x.type === 10).map((x) => x.content).join("\n");
const none = { b: { components: [], allowed_mentions: { parse: [0] } } }, first = () => (owed()[0] || none).b;
const owed = () => posts.filter((p) => p.to === OWNER), toPlayer = () => posts.filter((p) => p.to !== OWNER);
const ids = (m) => parts((m || {}).components).map((b) => b.custom_id).filter(Boolean);
const press = (id, uid, message) => earnInteraction(env, { data: { custom_id: id }, user: { id: uid || OWNER }, message: message || (owed().length ? { components: owed().at(-1).b.components } : undefined) });
const P1 = "fmpaid:" + W1 + ":201", U1 = "fmunpaid:" + W1 + ":201", P2 = "fmpaid:" + W1 + ":202";

// one message a day, with everything that waits
fresh(); two(); at("2026-12-22T14:55:00Z"); await cron(); ok("nothing before 10 AM Eastern", !owed().length);
at("2026-12-22T15:00:00Z"); await cron(); let m = first();
ok("10 AM: one message to the owner's account, both claims in it, nobody else", posts.length === 1 && txt(m).includes("Madeupone") && txt(m).includes("Madeuptwo"), posts);
ok("a claim the player hasn't taken yet isn't in it", !JSON.stringify(m).includes("Notyet"));
ok("the exact mesos, the total, how late, and when they play", /2 Earn claims to pay\n\*\*145,500\*\* mesos, the oldest 9 days late/.test(txt(m)) && /84,000/.test(txt(m)) && /84,000\*\* mesos · \*\*9 days late\*\*\nPlays evenings, weekends/.test(txt(m)) && /discord.com\/users\/201\)/.test(txt(m)), m);
ok("each Paid button sits beside its own claim", parts(m.components).filter((x) => x.type === 9).every((x) => ({ 201: /Madeupone/, 202: /Madeuptwo/ })[x.accessory.custom_id.split(":")[2]].test(x.components[0].content) && x.accessory.label === "Paid"));
ok("a Paid button for each", String(ids(m)) === String([P1, P2]), ids(m));
for (let k = 0; k < 20; k++) { clock += 300e3; await cron(); } ok("once that day", owed().length === 1, owed().length);
at("2026-12-23T15:01:00Z"); await cron(); ok("again the next day", owed().length === 2);
ok("no timer ever records a payment", row("201").status === "claimed" && !logs("paid"));

// only the owner; pressed twice; the answer lost
let r = await press(P1, "201"); ok("the player themselves can't press it", r.type === 4 && r.data.flags === 64 && row("201").status === "claimed" && !logs("paid"), r);
r = await press(U1, "201"); ok("or Undo", r.type === 4 && r.data.flags === 64);
{ const e = env.ADMIN_IDS; env.ADMIN_IDS = ""; r = await press(P1, ""); ok("no owner set: nobody can", r.type === 4 && row("201").status === "claimed"); env.ADMIN_IDS = e; }
r = await press(P1); ok("the owner's press marks it paid and redraws the message", r.type === 7 && row("201").status === "paid" && String(ids(r.data)) === String([U1, P2]) && /1 Earn claim to pay\n\*\*61,500\*\* mesos/.test(txt(r.data)) && txt(r.data).includes(`told at <t:${row("201").t_paid + 600}:t>`), r);
const tp = row("201").t_paid; clock += 60e3; r = await press(P1);
ok("pressed again (or the first answer was lost): still one payment, first time kept, and it shows paid", r.type === 7 && logs("paid") === 1 && row("201").t_paid === tp && ids(r.data).includes(U1), r);
await Promise.all([press(P2), press(P2)]); ok("two presses at the same moment: one payment", logs("paid") === 2 && row("202").status === "paid", logs("paid"));
clock += 300e3; await cron(); ok("5 minutes on, the player has heard nothing", !toPlayer().length, toPlayer());

// a wrong press
r = await press(U1); ok("Undo puts it back to waiting, and says so", r.type === 7 && row("201").status === "claimed" && row("201").t_paid === null && logs("unpaid") === 1 && /is waiting again/.test(txt(r.data)) && !/already told/.test(txt(r.data)), r);
r = await press(U1); ok("Undo twice changes nothing more", logs("unpaid") === 1 && row("201").status === "claimed");
clock += 660e3; await cron(); ok("10 minutes on: only the player really paid gets the Sent message", toPlayer().length === 1 && toPlayer()[0].to === "202" && /^Sent: /.test(toPlayer()[0].b.content), toPlayer());
clock += 300e3; await cron(); ok("and gets it once", toPlayer().length === 1);
r = await press("fmunpaid:" + W1 + ":202"); ok("undone after the player was told: the owner is told that", /already told/.test(txt(r.data)) && row("202").status === "claimed", r.data);
at("2026-12-24T15:00:00Z"); await cron(); ok("undone claims are back in the next day's message", String(ids((owed().at(-1) || {}).b)) === String([P1, P2]));
await press(P1); await press(P2); clock += 660e3; await cron(); at("2026-12-25T15:20:00Z"); const n0 = owed().length; await cron(); ok("nothing left to pay: no message", owed().length === n0, owed().length - n0);

// paid by the admin page instead
fresh(); two(); at("2026-12-22T15:00:00Z"); await cron(); const old = { components: first().components };
const url = new URL("https://x/admin/payouts/paid"), H = { whoami: async () => ({ id: OWNER }), isAdmin: () => true, json: (o, s) => new Response(JSON.stringify(o), { status: s || 200 }) };
const admin = async (acct) => (await earnRoute(new Request(url, { method: "POST", body: JSON.stringify({ week: W1, acct }) }), env, url, H)).json();
const both = await Promise.all([admin("201"), admin("201")]);
ok("the admin page still marks it, once, and tells the player once", row("201").status === "paid" && logs("paid") === 1 && toPlayer().length === 1 && both.filter((x) => x.already).length === 1, [both, toPlayer().length]);
r = await press(P1, OWNER, old); ok("then Paid on the old message records nothing new", logs("paid") === 1 && ids(r.data).includes(U1), r);
at("2026-12-23T15:00:00Z"); await cron(); ok("and the reminder leaves it out", String(ids((owed().at(-1) || {}).b)) === String([P2]) && toPlayer().length === 1);

// Discord doesn't take it
for (const [name, a, code] of [["busy", [429, { retry_after: 900 }], "later"], ["refused", [400, {}], "refused"], ["messages closed", [403, { code: 50007 }], "closed"]]) {
  fresh(); two(); at("2026-12-22T15:00:00Z"); answers = [a]; await cron();
  ok(name + ": not called sent", state() === code, kv.get("earn:owed:" + OWNER));
  clock += 300e3; await cron(); ok(name + ": tried again 5 minutes later, then sent", owed().length === 2 && state() === "sent", [...kv]);
  clock += 3600e3; await cron(); ok(name + ": then left alone", owed().length === 2); }
fresh(); two(); at("2026-12-22T15:00:00Z"); answers = Array(400).fill([403, { code: 50007 }]); for (let k = 0; k < 150; k++) { await cron(); clock += 300e3; }
ok("refused all day: tries thin out to about one an hour", owed().length >= 12 && owed().length <= 20, owed().length);
fresh(); two(); at("2026-12-22T15:00:00Z"); answers = Array(9).fill(null); for (let k = 0; k < 40; k++) { await cron(); clock += 300e3; }
ok("no answer at all: two tries that day, never called sent", owed().length === 4 && state() === "unclear", owed().length);   // each try asks twice, under one nonce
ok("under one nonce, so Discord drops a repeat", new Set(owed().map((p) => p.b.nonce)).size === 1);
fresh(); two(); at("2026-12-22T15:00:00Z"); await cron(); await press(P1); clock += 660e3; answers = [[429, { retry_after: 900 }]]; await cron(); clock += 300e3; await cron(); clock += 300e3; await cron();
ok("the player's Sent message: busy, then sent, once", toPlayer().length === 2, toPlayer().length);

fresh(); two(); at("2026-12-22T15:00:00Z"); await cron(); await press(P1); clock += 660e3; answers = [[403, { code: 50007 }]]; await cron();
r = await press(U1); ok("a player whose messages are closed was not told, and Undo doesn't say so", !/already told/.test(txt(r.data)), r.data);
await press(P1); clock += 660e3; await cron(); r = await press(U1); ok("told the second time: Undo says so", /already told/.test(txt(r.data)), r.data);

// the store is down when the button is pressed
breakDb = true; r = await press(P2); ok("couldn't save: says so, and shows nothing as paid", r.type === 4 && r.data.flags === 64 && /couldn't confirm/.test(r.data.content) && row("202").status === "claimed", r); breakDb = false;
r = await press("fmpaid:" + W2 + ":203"); ok("a claim nobody has taken can't be marked by a made-up button", row("203").status === "open" && !ids(r.data).some((x) => /203/.test(x)));
r = await press("fmpaid:2020-01-01:9"); ok("a claim that isn't there: says so", r.type === 4);

// a payday that fails can't stop the reminder
fresh(); two(); at("2026-12-25T15:00:00Z"); await cron().catch(() => {}); ok("Friday: the reminder goes out whatever payday does", owed().length === 1);
// Discord's limits, with the longest of everything
fresh(); for (let k = 0; k < 40; k++) claim(W1, "2000000000000000" + (10 + k), "Abcdefghijkl" + (k % 10), 123456789, "claimed", S("2026-12-01T18:00:00Z"), "morning,afternoon,evening,late,weekend");
kv.set("earn:mesoemoji", "1234567890123456789"); at("2026-12-22T15:00:00Z"); clock += 0; await cron(); m = first();
ok("40 claims: one message, the oldest " + OWE.max + ", and how many more", owed().length === 1 && ids(m).length === OWE.max && /31 more on/.test(txt(m)));
ok("within Discord's limits, the meso icon included", /<:meso:/.test(txt(m)) && txt(m).length <= 4000 && parts(m.components).length <= 40 && ids(m).every((x) => x.length <= 100) && m.flags === 32768 && !m.content && !m.embeds, [txt(m).length, parts(m.components).length]);
r = await press(ids(m)[0]); r = await press(ids(r.data)[0], OWNER, { components: r.data.components }); ok("and still after a press and an Undo, with its note", r.type === 7 && parts(r.data.components).length <= 40 && ids(r.data).length === OWE.max, parts(r.data.components).length);
ok("nobody is mentioned", m.allowed_mentions.parse.length === 0);

// the way in: Discord's signed request reaches the button, an unsigned one doesn't
fresh(); two(); at("2026-12-22T15:00:00Z"); await cron();
if (!process.env.EARN) {
  const worker = (await import(pathToFileURL(SRC + "index.js").href)).default, keys = await crypto.subtle.generateKey({ name: "Ed25519" }, true, ["sign", "verify"]), hex = (b) => Buffer.from(b).toString("hex");
  env.DISCORD_PUBLIC_KEY = hex(await crypto.subtle.exportKey("raw", keys.publicKey));
  const body = JSON.stringify({ type: 3, data: { custom_id: P1 }, user: { id: OWNER }, message: { components: first().components } }), ts = String(Math.floor(clock / 1000));
  const go = (sig) => worker.fetch(new Request("https://api.maplefm.gg/interactions", { method: "POST", body, headers: { "X-Signature-Ed25519": sig, "X-Signature-Timestamp": ts } }), env, { waitUntil() {} });
  let q = await go("00".repeat(64)); ok("a forged press is refused", q.status === 401 && row("201").status === "claimed", q.status);
  q = await go(hex(await crypto.subtle.sign("Ed25519", keys.privateKey, new TextEncoder().encode(ts + body)))); const j = await q.json(); ok("a real one is recorded", j.type === 7 && row("201").status === "paid", j);
}
console.log(fails ? fails + " failed" : "all passed"); process.exit(fails ? 1 : 0);
