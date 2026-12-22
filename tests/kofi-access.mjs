// Mega Deals from the first Ko-fi payment to the last, across Ko-fi, Discord and the site, and the monthly thank-you by
// name (owner, Dec 22 2026). A made-up Discord server with made-up members; Ko-fi's own bot is played by the test, once the
// way its help page describes it and once doing nothing. Nothing leaves this machine.
// Run: node tests/kofi-access.mjs            SRC=<folder> checks another copy of worker/src
import fs from "node:fs"; import os from "node:os"; import path from "node:path"; import { spawnSync } from "node:child_process"; import { DatabaseSync } from "node:sqlite"; import { fileURLToPath, pathToFileURL } from "node:url";
const HERE = path.dirname(fileURLToPath(import.meta.url)), SRC = process.env.SRC || path.join(HERE, "../worker/src"), get = (f) => import(pathToFileURL(path.join(SRC, f)).href);
const I = await get("index.js"), Y = await get("kofi.js"), M = await get("messages.js");
let fails = 0; const ok = (n, c, x) => { console.log((c ? "ok   " : "FAIL ") + n + (c ? "" : " | " + String(JSON.stringify(x)).slice(0, 600))); if (!c) fails++; };
let T = Date.parse("2026-12-23T17:20:00Z"); Date.now = () => T; const sec = () => Math.floor(T / 1000), DAY = 86400e3;
const ROLE = { "Mega Deals": "R1", Club: "R2", Suuushi: "R3", curryishott: "R4", Tiger: "R5", FangBlade: "R6", "Beta Tester": "R7", Crown: "R8", Scout: "R9", Titan: "R10", Windia: "R11", Zenith: "R12", Both: "R13", "Mega Deals Windia": "R14", "Mega Deals Zenith": "R15" }, OWNER = "900000000000000001";
const keys = await crypto.subtle.generateKey("Ed25519", true, ["sign", "verify"]), hex = (b) => [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, "0")).join(""), PUB = hex(await crypto.subtle.exportKey("raw", keys.publicKey));
const db = new DatabaseSync(":memory:");
function world(on = {}) {
  for (const t of db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all()) db.exec("DELETE FROM " + t.name);
  const kv = { "worlds:ids": JSON.stringify({ at: 1, canList: true, roles: { Windia: "R11", Zenith: "R12", Both: "R13", megaDeals: "R1", mega: { Windia: "R14", Zenith: "R15" } } }) }, members = new Map(), dms = [], W = { kv, members, dms, posts: [], list: 200, refuse: 200, ranks: { who: {} }, files: { "data/messages.json": on }, calls: 0 };
  const stmt = (sql) => { let a = []; const o = { bind: (...x) => { a = x.map((v) => (v === undefined ? null : v)); return o; }, first: async () => db.prepare(sql).get(...a) || null, all: async () => ({ results: db.prepare(sql).all(...a) }), run: async () => ({ meta: { changes: Number(db.prepare(sql).run(...a).changes) } }) }; return o; };
  W.env = { DISCORD_BOT_TOKEN: "made-up", DISCORD_PUBLIC_KEY: PUB, KOFI_TOKEN: "made-up-token", SESSION_SECRET: "made-up", ADMIN_IDS: OWNER, INBOX_DB: { prepare: stmt, batch: async (p) => { for (const x of p) await x.run(); } },
    ACCOUNTS: { get: async (k, t) => { if (W.onGet) W.onGet(k); return kv[k] == null ? null : t === "json" ? JSON.parse(kv[k]) : kv[k]; }, put: async (k, v) => { kv[k] = v; }, delete: async (k) => { delete kv[k]; }, list: async ({ prefix }) => ({ keys: Object.keys(kv).filter((k) => k.startsWith(prefix)).map((name) => ({ name })), list_complete: true }) } };
  globalThis.fetch = async (u, o = {}) => {
    u = String(u); W.calls++; const m = o.method || "GET", say = (code, j = {}) => new Response(code === 204 ? null : JSON.stringify(j), { status: code });
    if (/raw\.githubusercontent|maplefm\.gg/.test(u)) { if (/ranks\.json/.test(u)) return W.ranks ? say(200, W.ranks) : say(500); const f = Object.keys(W.files).find((x) => u.includes(x)); return f ? say(200, W.files[f]) : say(404); }
    let r = /\/members\/(\w+)\/roles\/(\w+)$/.exec(u);
    if (r) { if (W.refuse !== 200 || W.refuseRole === r[2]) return say(W.refuse === 200 ? 403 : W.refuse); const x = members.get(r[1]); if (!x) return say(404); x.roles = x.roles.filter((y) => y !== r[2]); if (m === "PUT") x.roles.push(r[2]); return say(204); }
    if (/\/guilds\/\w+\/roles$/.test(u)) return say(200, Object.entries(ROLE).map(([name, id]) => ({ id, name })));
    if (/\/members\?/.test(u)) { if (W.list !== 200) return say(W.list, { retry_after: 0.01 }); const after = /after=(\d+)/.exec(u)[1]; return say(200, after === "0" ? [...members].map(([id, x]) => ({ user: { id, username: x.name }, roles: x.roles.slice() })) : []); }
    if (/\/members\/\w+$/.test(u)) { const x = members.get(u.split("/").pop()); return x ? say(200, { roles: x.roles.slice() }) : say(404); }
    if (/users\/@me\/channels$/.test(u)) return say(200, { id: "dm" + JSON.parse(o.body).recipient_id });
    if (/channels\/dm(\w+)\/messages$/.test(u)) { dms.push({ who: /dm(\w+)\//.exec(u)[1], body: JSON.parse(o.body) }); return say(200, { id: "1" }); }
    if (m === "POST" && /channels\/(\w+)\/messages$/.test(u)) { W.posts.push({ ch: /channels\/(\w+)\//.exec(u)[1], body: JSON.parse(o.body) }); return say(W.post || 200, { id: "2" }); }
    return say(200, {});
  };
  W.join = (id, ...roles) => members.set(id, { name: "Member " + id.slice(-2), roles: roles.map((r) => ROLE[r]) });
  W.has = (id, r) => members.get(id).roles.includes(ROLE[r]);
  W.account = (id, more) => { kv["acct:" + id] = JSON.stringify({ id, name: "Member " + id.slice(-2), ign: "", roles: [], ...more }); }; W.acct = (id) => JSON.parse(kv["acct:" + id]);
  W.pay = (id, tier, amount = "15") => I.kofi(new Request("https://api.test/kofi", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ verification_token: "made-up-token", type: tier ? "Subscription" : "Donation", is_subscription_payment: !!tier, tier_name: tier || null, amount, currency: "USD", discord_userid: id, kofi_transaction_id: "tx" + W.calls + T, from_name: "Someone Made Up" }) }), W.env);
  W.hour = async (n = 1) => { for (let i = 0; i < n; i++) { T += 3600e3; await I.syncRoles(W.env); } }; W.rep = () => JSON.parse(kv["kofi-access"]);
  W.site = (id) => (W.acct(id).roles || []).includes(ROLE["Mega Deals"]);       // what isClub and hasMega read
  W.press = async (id, custom_id, value) => { const body = JSON.stringify({ type: value === undefined ? 3 : 5, user: { id }, data: { custom_id, components: value === undefined ? undefined : [{ type: 1, components: [{ custom_id: "n", value }] }] } }), ts = "1";
    const sig = hex(await crypto.subtle.sign("Ed25519", keys.privateKey, new TextEncoder().encode(ts + body)));
    return (await I.default.fetch(new Request("https://api.test/interactions", { method: "POST", body, headers: { "X-Signature-Ed25519": sig, "X-Signature-Timestamp": ts } }), W.env, { waitUntil() {} })).json(); };
  W.wall = async () => (await I.default.fetch(new Request("https://api.test/public/supporters"), W.env, { waitUntil() {} })).json();
  return W;
}
const A = "500000000000000001", B = "500000000000000002", C = "500000000000000003", D = "500000000000000004";

// ---------------------------------------------------------------- one membership, start to finish
let w = world({ kofi_truth: true }); w.join(OWNER, "Mega Deals"); w.join(A); w.account(A);
await w.pay(A, "Tiger"); ok("a Tiger payment gives the tier role and Mega Deals at once", w.has(A, "Tiger") && w.has(A, "Mega Deals"), w.members.get(A));
ok("the channel and the site are open when the thank-you says so, for the member's own world only", w.has(A, "Mega Deals Windia") && !w.has(A, "Mega Deals Zenith") && w.site(A) && /On now[^]*Mega Deals[^]*Still to come/.test(w.dms.find((x) => x.who === A).body.embeds[0].description), [w.members.get(A), w.dms]);
await w.hour();
let r = w.rep(); ok("and the check says a membership is behind it", r.why.membership === 1 && r.why.owner === 1 && !r.ended.length && !r.missing.length && !r.unpaid.length && Y.accessLine(r, sec()) === "", r);
T += 30 * DAY; await w.pay(A, "Tiger"); await w.hour(); ok("a renewal changes nothing", w.has(A, "Mega Deals") && w.rep().why.membership === 1 && w.dms.filter((x) => x.who === A).length === 1, w.dms.length);
// cancelled: Ko-fi's bot takes back only the role that was set up there, and tells us nothing
T += 31 * DAY; w.members.get(A).roles = w.members.get(A).roles.filter((x) => x !== ROLE.Tiger); await w.hour(); ok("a few days of grace for a late card", !w.rep().ended.length);
T += 5 * DAY; w.members.get(A).roles = w.members.get(A).roles.filter((x) => x !== ROLE.Tiger); await w.hour(); r = w.rep();
ok("membership over, Tiger role gone, Mega Deals left behind: found by itself once the paid month and 5 days of grace are over", r.ended.length === 1 && r.ended[0] === A && r.why.membership === 0, r);
ok("and said in the morning report, without a name or an id", /1 person still has it after their membership ended/.test(Y.accessLine(r, sec())) && !Y.accessLine(r, sec()).includes(A), Y.accessLine(r, sec()));
await w.hour(24 * 5); ok("only counted: with kofi_end off, nobody loses anything", w.has(A, "Mega Deals") && w.site(A));
w.files["data/messages.json"].kofi_end = true; await w.hour(); ok("with kofi_end on, it is taken back after 3 days", !w.has(A, "Mega Deals") && !w.rep().ended.length, w.rep());
ok("the site closes with it", !w.site(A), w.acct(A)); ok("and the owner is told, once", w.dms.filter((x) => x.who === OWNER && /Mega Deals ended/.test(JSON.stringify(x))).length === 1 && (await w.hour(3), w.dms.filter((x) => /Mega Deals ended/.test(JSON.stringify(x))).length === 1));
await w.pay(A, "Tiger"); await w.hour(); ok("coming back within the year: Mega Deals is back within the hour", w.has(A, "Mega Deals") && w.site(A), w.rep());
w.members.get(A).roles = [ROLE.Tiger]; await w.hour(); ok("also when only Ko-fi's bot gave the tier role back", w.has(A, "Mega Deals") && w.site(A), w.rep());

w = world({ kofi_end: true, kofi_truth: true }); w.join(A); w.account(A); await w.pay(A, "Tiger"); T += 36 * DAY; await w.hour();
r = w.rep(); ok("unpaid for 36 days but still wearing the Tiger role: counted, and never taken away on a guess", r.unpaid.length === 1 && w.has(A, "Mega Deals") && !r.ended.length, r);
w = world({ kofi_end: true, kofi_truth: true }); w.join(A); w.account(A); await w.pay(A, "Tiger"); w.members.get(A).roles = [ROLE["Mega Deals"], ROLE.curryishott]; await w.pay(A, "curryishott", "10"); await w.hour(24 * 4);
ok("moving down to a smaller tier ends Mega Deals too", !w.has(A, "Mega Deals") && w.has(A, "curryishott"), w.members.get(A));

w = world({ kofi_truth: true }); w.join(A); w.refuseRole = ROLE["Mega Deals Windia"]; await w.pay(A, "Tiger"); { const t = w.dms.find((x) => x.who === A).body.embeds[0].description; ok("the channel didn't open: Mega Deals is still to come, not on now", t.indexOf("Mega Deals") > t.indexOf("Still to come") && t.indexOf("Still to come") > 0, t); }
w = world({ kofi_truth: true }); w.join(B, "Zenith"); await w.pay(B, "Tiger"); ok("someone in Zenith gets Zenith's channel", w.has(B, "Mega Deals Zenith") && !w.has(B, "Mega Deals Windia"));

// ---------------------------------------------------------------- who must never lose it
w = world({ kofi_end: true, kofi_truth: true }); w.join(OWNER, "Mega Deals"); w.join(A, "Mega Deals"); w.join(B, "Mega Deals", "Club"); w.join(C, "Mega Deals"); w.join(D, "Mega Deals"); w.kv["kofi:" + C] = "120"; w.account(D, { ign: "Scanny" }); w.ranks = { who: { Scanny: { d: [60000, 0] } } };
await w.hour(24 * 6); r = w.rep(); ok("given by hand, Club, $100 in total, 50,000 sales and the owner all keep it", [OWNER, A, B, C, D].every((x) => w.has(x, "Mega Deals")) && r.byHand.length === 1 && r.byHand[0] === A && r.why.club === 1 && r.why.total === 1 && r.why.scanning === 1, r);
w = world({ kofi_end: true, kofi_truth: true }); w.join(D, "Mega Deals"); w.account(D, { ign: "Scanny" }); w.kv["kofi-welcomed:" + D + ":Tiger"] = "1"; w.ranks = null; await w.hour(24 * 6);
ok("the ranks can't be read: nobody is judged, so nobody loses it", w.has(D, "Mega Deals") && w.rep().unsure.length === 1, w.rep());
w = world({ kofi_end: true, kofi_truth: true }); w.join(D, "Mega Deals"); w.kv["kofi-welcomed:" + D + ":Tiger"] = "1"; await w.hour(); w.list = 503; const before = w.kv["kofi-access"]; await w.hour(24 * 6);
ok("Discord won't give the member list: nothing is changed", w.has(D, "Mega Deals") && w.kv["kofi-access"] === before && w.kv["roles:err"]);
ok("and after a day the morning report says the check is stale", /hasn't been checked since/.test(Y.accessLine(w.rep(), sec())));

// ---------------------------------------------------------------- the site follows Discord
w = world(); w.join(A, "Mega Deals"); w.account(A, { roles: [ROLE["Mega Deals"]] }); w.ranks = null; w.members.get(A).roles = []; await w.hour();
ok("a role taken away in Discord closes the site within the hour, even when the ranks can't be read", !w.site(A), w.acct(A));
w = world(); w.join(A, "Mega Deals"); w.account(A, { roles: [ROLE["Mega Deals"]] }); w.members.delete(A); w.join(B); await w.hour(); ok("leaving the server closes it", !w.site(A) && w.acct(A).inGuild === false); w.join(A, "Mega Deals"); await w.hour(); ok("and coming back opens it", w.site(A) && w.acct(A).inGuild === true, w.acct(A));
w = world(); w.join(A, "Mega Deals"); w.account(A, { roles: [ROLE["Mega Deals"]] }); w.list = 429; await I.syncRoles(w.env); ok("too many requests: what the site knew stays, and it is noted", w.site(A) && w.kv["roles:err"]);
w = world(); for (let i = 0; i < 60; i++) { const id = "6000000000000000" + String(10 + i); w.join(id); w.account(id); } w.calls = 0; await I.syncRoles(w.env); ok("one list for everyone, not a question per account", w.calls < 10, w.calls);
w = world(); w.join(D); w.account(D, { ign: "Scanny" }); w.ranks = { who: { Scanny: { d: [60000, 0] } } }; let reads = 0; w.onGet = (k) => { if (k === "acct:" + D && ++reads === 2) { const a = w.acct(D); a.paypal = "saved-meanwhile"; w.kv["acct:" + D] = JSON.stringify(a); } }; await w.hour();
ok("something a player saves while the roles are handed out isn't lost", w.acct(D).paypal === "saved-meanwhile" && w.has(D, "Mega Deals") && w.site(D), w.acct(D));
w = world(); w.join(A, "Tiger"); await w.hour(); ok("someone owed Mega Deals is counted while the switch is off, not changed", w.rep().missing.length === 1 && !w.has(A, "Mega Deals"));
w.files["data/messages.json"].kofi_truth = true; w.refuse = 403; await w.hour(); ok("Discord refuses the role: still counted as missing", w.rep().missing.length === 1); w.refuse = 200; await w.hour(); ok("and given on the next hour", w.has(A, "Mega Deals") && !w.rep().missing.length);

// ---------------------------------------------------------------- thanked by name, once a month
const named = async (W, id) => (await W.wall()).find((x) => x.shown && (x.name === "Member " + id.slice(-2) || x.ign));
w = world({ kofi_truth: true, kofi_names: true }); w.join(OWNER); w.join(A); w.account(A, { ign: "TigerIgn", inGuild: true }); await w.pay(A, "Tiger"); await w.hour();
let dm = w.dms.find((x) => x.who === A).body; ok("the thank-you asks, with buttons for the in-game name, another name and no", /May we thank you by name/.test(JSON.stringify(dm.embeds)) && dm.components[0].components.map((b) => b.custom_id).join() === "fmname:ign,fmname:pick,fmname:no", dm.components);
ok("no answer yet: no name anywhere to print", !(await named(w, A)) && Y.nameState(2, { ti: 2, t: sec() }, null, "TigerIgn", sec()).why === "no answer", await w.wall());
let p = await w.press(A, "fmname:ign"); ok("yes with the in-game name", /TigerIgn/.test(p.data.content) && p.data.flags === 64 && (await named(w, A)).shown === "TigerIgn", [p, await w.wall()]);
ok("the owner hears the answer", w.dms.some((x) => x.who === OWNER && /may be named/.test(JSON.stringify(x))));
p = await w.press(A, "fmname:pick"); ok("another name: a form opens", p.type === 9 && p.data.components[0].components[0].max_length === 20, p);
await w.press(A, "fmname:set", "  Tiger   Fan "); ok("the typed name is the one shown", (await named(w, A)).shown === "Tiger Fan", await w.wall());
for (const bad of ["https://x.gg", "@everyone", "**x**", "<@1>", "a", "", "x".repeat(21), "--", "discord.gg/x"]) { const q = await w.press(A, "fmname:set", bad); if (!/can't be shown/.test(q.data.content) || (await named(w, A)).shown !== "Tiger Fan") ok("a name that could be a link, a ping or nothing is refused: " + bad, false, q); }
ok("links, pings, formatting and empty names are refused", true);
const nk = (await named(w, A)).nk; ok("each person has a mark that isn't their Discord id and never changes", /^[0-9a-f]{12}$/.test(nk) && !JSON.stringify(await w.wall()).includes(A) && (await named(w, A)).nk === nk, nk);
T += 36 * DAY; ok("not paid for 36 days: not named, though the role is still there", !(await named(w, A)) && w.has(A, "Tiger"));
await w.pay(A, "Tiger"); ok("paid again: named again, without asking twice", (await named(w, A)).shown === "Tiger Fan" && w.dms.filter((x) => x.who === A).length === 1, w.dms.filter((x) => x.who === A).length);
w.members.get(A).roles = [ROLE.curryishott]; await w.pay(A, "curryishott", "10"); ok("moved to a smaller tier: not named", !(await named(w, A)));
w.members.get(A).roles = [ROLE.Tiger]; ok("wearing a Tiger role someone forgot, but paying for a smaller tier: not named", !(await named(w, A)));
await w.pay(A, "Tiger"); await w.press(A, "fmname:no"); ok("changed their mind: not named, and off the supporters wall", !(await w.wall()).length, await w.wall());
w = world({ kofi_truth: true, kofi_names: true }); w.join(B); await w.pay(B, "Suuushi", "5"); ok("a smaller tier isn't asked for a name, but can take theirs off the wall", w.dms.find((x) => x.who === B).body.components[0].components.map((b) => b.custom_id).join() === "fmname:no" && !/market close/.test(JSON.stringify(w.dms)));
await w.press(B, "fmname:no"); ok("and does", !(await w.wall()).length);
w = world({ kofi_truth: true }); w.join(A); await w.pay(A, "Tiger"); ok("switched off: nobody is asked and the thank-you promises no mention", !w.dms[0].body.components && !/market close/.test(JSON.stringify(w.dms[0])), w.dms[0]);
w.files["data/messages.json"].kofi_names = true; w.kv["kofi-rolewatch:seeded"] = "1"; for (let i = 0; i < 4; i++) { T += 300e3; await I.kofiRoleWatch(w.env); }
ok("someone thanked before is asked once when it is switched on", w.dms.filter((x) => x.who === A && /A question from Club FM/.test(JSON.stringify(x))).length === 1, w.dms.length);
w = world({ kofi_names: true }); w.join(A, "Tiger"); w.kv["kofi-name:" + A] = JSON.stringify({ ok: true, how: "own", name: "Early Bird", t: 1 }); ok("a yes with no payment seen yet waits for one", !(await named(w, A)) && /no payment/.test(JSON.stringify(Y.nameState(2, null, { ok: true, how: "own", name: "Early Bird" }, "", sec()))));
const list = [{ shown: "X", nk: "aa" }, { shown: "Y", nk: "bb" }, { shown: "", nk: "cc" }];
ok("from the 3rd, a mention that hasn't happened is noticed; before that it isn't late", Y.notNamed(list, { aa: "2026-12", bb: "2026-11" }, "2026-12-03").length === 1 && Y.notNamed(list, {}, "2026-12-02").length === 0 && Y.notNamed(list, null, "2026-12-09").length === 0);

// ---------------------------------------------------------------- the streamers' weekly note
const monday = () => { T = Date.parse("2026-12-28T15:10:00Z"); };       // Monday, 10:10 AM Eastern
const ROWS = { at: 1, rows: [{ item: "Tobi Throwing-Stars", typ: 300000, salesN: 90, kind: "sale", conf: "watched", basis: "24h", daily: [[1, 250000], [2, 255000], [3, 270000], [4, 290000], [5, 300000]] }, { item: "Work Gloves", typ: 5e6, salesN: 40, kind: "sale", conf: "watched", equip: true }] };
const chat = async (W, item, n, chan) => { for (let i = 0; i < n; i++) { T += 61e3; await I.default.fetch(new Request("https://api.test/chat/price?q=" + encodeURIComponent(item), { headers: { "Nightbot-Channel": "name=" + chan + "&provider=twitch", "CF-Connecting-IP": "10.0.0." + (i % 200) } }), W.env, { waitUntil() {} }); } };
const week = async (chans, on = true) => { const W = world({ streamer_week: on }); W.files["data/summary-public.json"] = ROWS; T = Date.parse("2026-12-24T17:00:00Z"); for (const c of chans) { await chat(W, "tobi throwing-stars", 5, c); await chat(W, "work gloves", 2, c); } monday(); return W; };
w = await week(["madeupone", "madeuptwo", "madeupthree"]); let out = await I.streamerWeek(w.env), note = w.posts[0] && w.posts[0].body.embeds[0], N = JSON.stringify(note || {});
ok("Monday 10 AM: one note with the week's total and the items asked about", out === "sent" && /\*\*21\*\* prices/.test(N) && /Tobi Throwing-Stars\*\* 15 times/.test(N), [out, note]);
ok("no channel is named, and the database kept no channel or viewer beside an item", !/madeup/i.test(N) && db.prepare("SELECT * FROM asked").all().every((x) => Object.keys(x).join() === "day,item,n"), N);
ok("an item asked about fewer than 10 times stays out: it could point at one stream", !/Work Gloves/.test(N), N);
ok("a real move is worth mentioning, against a week ago", /up 20% in Windia/.test(N), N);
ok("once", (await I.streamerWeek(w.env)) === "done" && w.posts.length === 1);
w = await week(["madeupone", "madeuptwo"]); ok("only two channels: nothing is said, their numbers would show", (await I.streamerWeek(w.env)) === "nothing to say" && !w.posts.length);
w = await week(["madeupone", "madeuptwo", "madeupthree"], false); ok("switched off: nothing", (await I.streamerWeek(w.env)) === "off" && !w.posts.length);
w = await week(["madeupone", "madeuptwo", "madeupthree"]); w.post = 403; const no = await I.streamerWeek(w.env); w.post = 200; ok("refused: tried again, then sent", no === "refused" && (await I.streamerWeek(w.env)) === "sent");
w = await week(["madeupone", "madeuptwo", "madeupthree"]); w.post = 503; await I.streamerWeek(w.env); w.post = 200; ok("no clear answer: never sent twice", (await I.streamerWeek(w.env)) === "done" && w.posts.length === 1);

// ---------------------------------------------------------------- planted faults
if (!process.env.SRC) for (const [n, file, x, y, want] of [
  ["a role left behind isn't noticed", "kofi.js", "(sub || d.knew[id] ? out.ended : out.byHand).push(id);", "out.byHand.push(id);", "Mega Deals left behind"],
  ["on now before it is open", "index.js", 'failed.includes("Mega Deals") && await openMega(env, H, id)', 'failed.includes("Mega Deals")', "still to come, not on now"],
  ["someone given it by hand loses it", "kofi.js", "(sub || d.knew[id] ? out.ended : out.byHand).push(id);", "out.ended.push(id);", "given by hand, Club"],
  ["taken back at once", "kofi.js", "END_AFTER = 3 * DAY", "END_AFTER = 300 * DAY", "taken back after 3 days"],
  ["taken away without the switch", "index.js", "if (on.kofi_end) {", "if (true) {", "with kofi_end off"],
  ["judged without the ranks", "index.js", "caught = sales ? {} : null;", "caught = {};", "the ranks can't be read: nobody is judged"],
  ["half a member list reads as people who left", "index.js", "if (!Array.isArray(ms)) return null;", "if (!Array.isArray(ms)) return out;", "too many requests"],
  ["the site waits for the ranks again", "index.js", "if (!sameRoles(a.roles, have)", "if (false && !sameRoles(a.roles, have)", "even when the ranks can't be read"],
  ["a save is lost", "index.js", "const a = await env.ACCOUNTS.get(key, \"json\"); if (a) await env.ACCOUNTS.put(key, JSON.stringify(Object.assign(a, what)));", "const a = globalThis.OLD || (globalThis.OLD = await env.ACCOUNTS.get(key, \"json\")); delete a.paypal; await env.ACCOUNTS.put(key, JSON.stringify(Object.assign(a, what)));", "isn't lost"],
  ["named without a yes", "kofi.js", 'if (!rec) return { why: "no answer" };', 'if (!rec) rec = { ok: true, how: "ign" };', "no answer yet"],
  ["named after the money stopped", "kofi.js", "if (!paidNow(sub, t) || sub.ti < MEGA_TIER)", "if (false)", "not paid for 36 days"],
  ["a no still shows on the wall", "index.js", "if (r && r.ok === false) hidden.add", "if (false) hidden.add", "off the supporters wall"],
  ["a link is taken as a name", "kofi.js", "[\\p{L}\\p{N} _'-]{2,20}", "[^]{1,60}", "could be a link"],
  ["two channels' numbers are shown", "messages.js", "d.channels < 3", "d.channels < 1", "only two channels"],
  ["rare items are listed", "messages.js", "x.n >= 10", "x.n >= 1", "fewer than 10 times"]]) {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), "ka-")); fs.cpSync(path.join(HERE, "../worker/src"), d, { recursive: true }); const f = path.join(d, file), src = fs.readFileSync(f, "utf8");
  if (src.split(x).length !== 2) { ok("planted fault caught: " + n, false, "could not be planted"); continue; }
  fs.writeFileSync(f, src.replace(x, () => y)); fs.writeFileSync(path.join(d, "package.json"), '{"type":"module"}');
  const o = spawnSync(process.execPath, [fileURLToPath(import.meta.url)], { env: { ...process.env, SRC: d }, encoding: "utf8" });
  ok("planted fault caught: " + n, o.stdout.split("\n").some((l) => l.startsWith("FAIL") && l.includes(want)) && /checks ran/.test(o.stdout), o.stdout.split("\n").filter((l) => /^FAIL/.test(l)).join(" / ").slice(0, 400) + o.stderr.slice(-300)); fs.rmSync(d, { recursive: true });
}
console.log((fails ? fails + " failed" : "all passed") + ", checks ran"); process.exit(fails ? 1 : 0);
